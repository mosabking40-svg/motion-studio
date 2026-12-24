import React, { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Flame, Headphones, Loader2, SlidersHorizontal, Zap } from "lucide-react";
import { buildEdgeAssetProxyUrl, isYoutubeEpisode, resolveEpisodeTitle } from "../lib/archiveHelpers";
import type { SceneOverridePayload, StoryboardEntry } from "../types";
import type { AtharEpisode } from "../types/atharStudio";
import { StoryboardReviewGrid } from "./StoryboardReviewGrid";

export interface DraftVerdictCardProps {
  draft: AtharEpisode;
  busy?: boolean;
  onApproveRender: (
    draft: AtharEpisode,
    tweaks: {
      title_override?: string;
      cover_url_override?: string;
      scene_overrides?: SceneOverridePayload[];
    },
  ) => Promise<void>;
  onSaveSceneOverride?: (draft: AtharEpisode, override: SceneOverridePayload) => Promise<void>;
  onKillAndRegenerate: (draft: AtharEpisode) => Promise<void>;
}

/**
 * Minimal 2-Minute Verdict Card (`DecisionRoomPage`):
 * - Displays contrarian hook & angle
 * - Playable Gemini TTS narration audio player
 * - All 3 `Test & Compare` cover previews (A/B/C) or TikTok cover
 * - Compact visual strip of fetched B-roll / archival scene thumbnails
 * - Optional title/URL tweaks tucked inside a collapsed drawer
 * - Strictly 2 primary buttons: «اعتماد ورندر النهائي» | «إعدام وتوليد فكرة جديدة»
 */
export const DraftVerdictCard: React.FC<DraftVerdictCardProps> = ({
  draft,
  busy = false,
  onApproveRender,
  onSaveSceneOverride,
  onKillAndRegenerate,
}) => {
  const [tweaksOpen, setTweaksOpen] = useState(false);
  const [titleOverride, setTitleOverride] = useState("");
  const [coverOverride, setCoverOverride] = useState("");
  const [pendingOverrides, setPendingOverrides] = useState<Record<number, SceneOverridePayload>>({});
  const [activeAction, setActiveAction] = useState<"approve" | "kill" | null>(null);

  const isYt = isYoutubeEpisode(draft);
  const manifest = draft.draft_manifest || draft.script_json?.draft_manifest || null;
  const tag = manifest?.release_tag || `draft-${draft.id}`;
  const title = resolveEpisodeTitle(draft);
  const hook =
    manifest?.hook ||
    draft.script_json?.hunter_brief?.contrarian_hook_seed ||
    draft.script_json?.scenes?.[0]?.displayText ||
    title;
  const angle =
    manifest?.angle ||
    draft.script_json?.hunter_brief?.hidden_mechanism ||
    draft.script_json?.subtitle ||
    "";

  const audioSrc =
    (manifest?.audio_preview?.name
      ? buildEdgeAssetProxyUrl({
          tag: manifest.audio_preview.tag || tag,
          asset: manifest.audio_preview.name,
          inline: true,
        })
      : null) ||
    (manifest?.audio_preview?.download_url
      ? buildEdgeAssetProxyUrl({ url: manifest.audio_preview.download_url, inline: true })
      : null);

  const coverEntries: Array<{ key: "A" | "B" | "C"; url: string }> = [];
  for (const variant of (isYt ? (["A", "B", "C"] as const) : (["A"] as const))) {
    const info = manifest?.covers?.[variant];
    const fallbackUrl =
      variant === "A"
        ? draft.cover_a_url || draft.script_json?.covers?.coverAUrl || draft.cover_url
        : variant === "B"
          ? draft.cover_b_url || draft.script_json?.covers?.coverBUrl
          : draft.cover_c_url || draft.script_json?.covers?.coverCUrl;
    const resolved =
      (info?.name
        ? buildEdgeAssetProxyUrl({ tag: info.tag || tag, asset: info.name, inline: true })
        : null) ||
      (fallbackUrl ? buildEdgeAssetProxyUrl({ url: fallbackUrl, inline: true }) || fallbackUrl : null);
    if (resolved) coverEntries.push({ key: variant, url: resolved });
  }

  const sceneThumbs =
    manifest?.scene_thumbnails?.length
      ? manifest.scene_thumbnails
      : draft.script_json?.scene_preview_thumbnails || [];

  const isFastTest45s = Boolean(manifest?.fast_test_45s || draft.script_json?.fast_test_45s);

  const storyboardEntries = useMemo<StoryboardEntry[]>(() => {
    const rawSb =
      (Array.isArray(manifest?.storyboard) && manifest.storyboard.length > 0
        ? manifest.storyboard
        : null) ||
      (Array.isArray(draft.storyboard) && draft.storyboard.length > 0
        ? (draft.storyboard as StoryboardEntry[])
        : null);
    if (rawSb) {
      return rawSb.map((item, idx) => {
        const pending = pendingOverrides[item.scene_index ?? idx];
        return {
          ...item,
          ...(pending || {}),
          scene_index: item.scene_index ?? idx,
        };
      });
    }
    const scenes = draft.script_json?.scenes || [];
    let cursor = 0;
    return scenes.map((sc, idx) => {
      const dur = Number(sc.estimatedDurationSec || 4.0);
      const pending = pendingOverrides[idx];
      const entry: StoryboardEntry = {
        scene_id: sc.id,
        start_sec: cursor,
        end_sec: cursor + dur,
        spoken_text: String(sc.displayText || sc.narration_text || sc.narration || ""),
        visual_mode: String(sc.template || "editorial_scene"),
        literal_prop_prompt: sc.literal_prop_prompt || "",
        broll_query: sc.broll_query || sc.visual_search_query_en || "",
        media_url: sc.mediaUrl || sc.imageUrl || sc.mediaPath || "",
        cutout_url: sc.cutout_url || "",
        bg_blur_url: sc.bg_blur_url || "",
        video_url: sc.video_url || "",
        collage_accent: sc.collage_accent || (idx % 2 === 1 ? "crimson" : "gold"),
        stamp_text: sc.stamp_text ?? sc.stampText ?? null,
        highlight_words: sc.highlight_words || sc.highlightWords || [],
        station_label: sc.station_label || sc.chapterTitle || "",
        custom_override_url: sc.custom_override_url || null,
        custom_override_type: sc.custom_override_type || null,
        regenerate_requested: sc.regenerate_requested || false,
        ...(pending || {}),
        scene_index: idx,
      };
      cursor += dur;
      return entry;
    });
  }, [manifest?.storyboard, draft.storyboard, draft.script_json?.scenes, pendingOverrides]);

  const handleSaveOverride = async (override: SceneOverridePayload) => {
    setPendingOverrides((prev) => ({
      ...prev,
      [override.scene_index]: { ...(prev[override.scene_index] || {}), ...override },
    }));
    if (onSaveSceneOverride) {
      await onSaveSceneOverride(draft, override);
    }
  };

  const handleApprove = async () => {
    setActiveAction("approve");
    try {
      const overridesList = Object.values(pendingOverrides);
      await onApproveRender(draft, {
        ...(titleOverride.trim() ? { title_override: titleOverride.trim() } : {}),
        ...(coverOverride.trim() ? { cover_url_override: coverOverride.trim() } : {}),
        ...(overridesList.length > 0 ? { scene_overrides: overridesList } : {}),
      });
    } finally {
      setActiveAction(null);
    }
  };

  const handleKill = async () => {
    setActiveAction("kill");
    try {
      await onKillAndRegenerate(draft);
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <section
      aria-label="بطاقة الحكم السريع على المسودة"
      data-role="draft-verdict-card"
      data-episode-id={draft.id}
      className="athar-hardware-card athar-hardware-card-gold p-5 sm:p-7 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-[#C9A86A]/18 border border-[#C9A86A]/45 text-[11px] font-bold text-[#F5E6C4]">
            {isYt ? "مسودة يوتيوب 1 → 4" : "مسودة تيك توك 9:16"}
          </span>
          {isFastTest45s ? (
            <span className="px-2 py-0.5 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[10px] font-bold text-[#F2D578] inline-flex items-center gap-1">
              <Zap className="w-3 h-3" />
              اختبار سريع 45ث
            </span>
          ) : null}
          <span className="athar-mono text-[11px] text-[#8E939C]" dir="ltr">
            {draft.slug}
          </span>
        </div>
        <span className="text-[11px] font-semibold text-[#C9A86A]">
          حكم في دقيقتين • بانتظار قرارك
        </span>
      </div>

      {/* Contrarian Hook & Angle */}
      <div className="space-y-2.5">
        <h2 className="text-lg sm:text-xl font-bold text-[#F3F0E8] leading-snug">
          {title}
        </h2>
        <div className="athar-recessed-well p-4 border-[#C9A86A]/30 space-y-1">
          <div className="text-[11px] font-bold text-[#C9A86A]">الخطاف الافتتاحي</div>
          <p className="text-sm sm:text-base font-semibold text-[#F3F0E8] leading-relaxed">
            «{hook}»
          </p>
        </div>
        {angle ? (
          <p className="text-xs sm:text-sm text-[#8E939C] leading-relaxed">
            <span className="text-[#C9A86A] font-semibold">الزاوية: </span>
            {angle}
          </p>
        ) : null}
      </div>

      {/* Playable Gemini TTS Audio Preview */}
      {audioSrc ? (
        <div className="athar-recessed-well p-3.5 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#F5E6C4] shrink-0">
            <Headphones className="w-4 h-4 text-[#C9A86A]" />
            <span>معاينة صوت Gemini TTS</span>
          </div>
          <audio
            controls
            preload="metadata"
            src={audioSrc}
            className="w-full h-9 accent-[#C9A86A]"
          />
        </div>
      ) : null}

      {/* 3 Test & Compare Cover Previews (A/B/C) or TikTok Cover */}
      {coverEntries.length > 0 ? (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#8E939C]">
            {isYt ? "معاينة الأغلفة الثلاثة (YouTube Test & Compare)" : "معاينة الغلاف الرأسي (9:16)"}
          </div>
          <div
            className={`grid gap-3 ${
              isYt ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 max-w-[220px]"
            }`}
          >
            {coverEntries.map((c) => (
              <div
                key={c.key}
                className="relative rounded-xl overflow-hidden border border-white/[0.1] bg-[#0B0C0F]"
              >
                <img
                  src={c.url}
                  alt={`Cover ${c.key}`}
                  loading="lazy"
                  className={`w-full object-cover ${isYt ? "aspect-video" : "aspect-[9/16]"}`}
                />
                <span className="absolute top-2 right-2 athar-mono text-[10px] font-bold px-2 py-0.5 rounded bg-[#0A0B0D]/88 border border-[#C9A86A]/45 text-[#C9A86A]">
                  {isYt ? `Test ${c.key}` : "9:16"}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Director Storyboard Review Gate (interactive grid of all scenes) */}
      {storyboardEntries.length > 0 ? (
        <StoryboardReviewGrid
          episode={draft}
          entries={storyboardEntries}
          busy={busy || activeAction !== null}
          onSaveOverride={handleSaveOverride}
        />
      ) : sceneThumbs.length > 0 ? (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#8E939C]">
            اللقطات والأرشيف المعتمد ({sceneThumbs.length})
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 athar-scrollbar">
            {sceneThumbs.map((t, i) => (
              <div
                key={`${t.scene_id || i}-${t.url}`}
                className="relative w-24 h-14 rounded-lg overflow-hidden border border-white/[0.08] bg-[#0B0C0F] shrink-0"
                title={`${t.scene_id || `S${i + 1}`} • ${t.tier || ""}`}
              >
                <img src={t.url} alt={t.scene_id || `Scene ${i + 1}`} loading="lazy" className="w-full h-full object-cover" />
                {t.video_url ? (
                  <span className="absolute bottom-1 left-1 text-[9px] font-bold px-1 rounded bg-[#E04F33] text-white">
                    B-ROLL
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Optional Collapsed Tweaks Drawer */}
      <div className="athar-recessed-well overflow-hidden">
        <button
          type="button"
          onClick={() => setTweaksOpen((v) => !v)}
          className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-[#8E939C] hover:text-[#F3F0E8] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#C9A86A]" />
            <span>تعديلات اختيارية (العنوان / رابط غلاف)</span>
          </span>
          {tweaksOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {tweaksOpen ? (
          <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={titleOverride}
              onChange={(e) => setTitleOverride(e.target.value)}
              placeholder="عنوان بديل اختياري..."
              className="h-10 px-3 rounded-xl bg-[#0A0B0D] border border-white/[0.1] focus:border-[#C9A86A] text-xs text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
            />
            <input
              type="url"
              value={coverOverride}
              onChange={(e) => setCoverOverride(e.target.value)}
              placeholder="رابط صورة غلاف مخصصة (HTTPS)..."
              className="h-10 px-3 rounded-xl bg-[#0A0B0D] border border-white/[0.1] focus:border-[#C9A86A] text-xs text-[#F3F0E8] placeholder:text-[#555A63] outline-none"
            />
          </div>
        ) : null}
      </div>

      {/* STRICTLY TWO PRIMARY ACTION BUTTONS */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
        <button
          type="button"
          disabled={busy || activeAction !== null}
          onClick={() => void handleApprove()}
          className="h-12 px-6 rounded-xl athar-btn-gold text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 flex-1"
        >
          {activeAction === "approve" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Check className="w-4 h-4" />
          )}
          <span>اعتماد ورندر النهائي</span>
        </button>

        <button
          type="button"
          disabled={busy || activeAction !== null}
          onClick={() => void handleKill()}
          className="h-12 px-6 rounded-xl athar-btn-danger-outline text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 flex-1 sm:flex-initial"
        >
          {activeAction === "kill" ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Flame className="w-4 h-4" />
          )}
          <span>إعدام وتوليد فكرة جديدة</span>
        </button>
      </div>
    </section>
  );
};
