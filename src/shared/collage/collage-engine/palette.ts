import type { MotionBeatSpec, VideoSceneSpec, VideoTimings } from "../types";

/**
 * Locked Athar Studio Dark Paper-Collage Documentary Palette.
 * High-contrast archival editorial canvas with warm gold & crimson accents.
 */
export const COLLAGE_PALETTE = {
  canvasBase: "#0E1014",
  canvasSurface: "#14171D",
  canvasElevated: "#1A1E26",
  paperLight: "#E8E1D3",
  paperWarm: "#DDD4C2",
  paperInk: "#171A20",
  gold: "#D4AF37",
  goldBright: "#F2D578",
  goldSoft: "rgba(212, 175, 55, 0.20)",
  goldBorder: "rgba(212, 175, 55, 0.48)",
  crimson: "#C62828",
  crimsonBright: "#E54848",
  crimsonSoft: "rgba(198, 40, 40, 0.22)",
  crimsonBorder: "rgba(198, 40, 40, 0.56)",
  textPrimary: "#F2EFE9",
  textMuted: "rgba(242, 239, 233, 0.72)",
  tapeTint: "rgba(232, 225, 211, 0.34)",
  gridLine: "rgba(242, 239, 233, 0.045)",
  gridDot: "rgba(212, 175, 55, 0.26)",
} as const;

export type CollageStageKind =
  | "cutout_prop"
  | "broll_video"
  | "archival_doc"
  | "investigation_board"
  | "data_hud";

export type CollageTransitionKind = "whip_pan" | "zoom_punch" | "zoom_out_grid";

export interface CollageBeatSlice {
  id: string;
  scene: VideoSceneSpec;
  sceneIndex: number;
  beatIndex: number;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  stageKind: CollageStageKind;
  transitionKind: CollageTransitionKind;
  accent: "gold" | "crimson";
  stationLabel: string;
  highlightWords: string[];
  stampText: string | null;
  cutoutUrl: string | null;
  bgBlurUrl: string | null;
  videoUrl: string | null;
  mediaUrl: string | null;
  activeMotionBeat?: MotionBeatSpec;
}

/**
 * Deterministic hash returning [0, 1). Strictly avoids non-deterministic randomness.
 */
export function collageHashUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function resolveAccentColor(accent: "gold" | "crimson" | undefined): string {
  return accent === "crimson" ? COLLAGE_PALETTE.crimson : COLLAGE_PALETTE.gold;
}

export function resolveAccentSoft(accent: "gold" | "crimson" | undefined): string {
  return accent === "crimson" ? COLLAGE_PALETTE.crimsonSoft : COLLAGE_PALETTE.goldSoft;
}

export function resolveAccentHex(scene: VideoSceneSpec, index = 0): "gold" | "crimson" {
  if (scene.collage_accent === "crimson" || scene.collage_accent === "gold") {
    return scene.collage_accent;
  }
  if (scene.highlighterColor === "crimson" || scene.emotion === "tension" || scene.emotion === "hook") {
    return "crimson";
  }
  return index % 2 === 1 ? "crimson" : "gold";
}

export function extractHighlightWords(scene: VideoSceneSpec): string[] {
  const fromStep2 = Array.isArray(scene.highlight_words) ? scene.highlight_words : [];
  const fromLegacy = Array.isArray(scene.highlightWords) ? scene.highlightWords : [];
  const merged = [...fromStep2, ...fromLegacy]
    .map((w) => String(w || "").trim())
    .filter((w) => w.length >= 2);
  if (merged.length > 0) {
    return Array.from(new Set(merged)).slice(0, 4);
  }
  const phrase = String(scene.highlightPhrase || scene.hookKeyword || "").trim();
  if (phrase) {
    return phrase.split(/\s+/).filter((w) => w.length >= 2).slice(0, 3);
  }
  return [];
}

export function resolveStationLabel(
  scene: VideoSceneSpec,
  index: number,
  totalScenes: number,
  fallbackStation?: string,
): string {
  const explicit = String(scene.station_label || "").trim();
  if (explicit) return explicit;
  const chTitle = String(scene.chapterTitle || "").trim();
  const chNum =
    scene.chapterNumber ??
    Math.min(5, Math.max(1, Math.floor((index * 5) / Math.max(1, totalScenes)) + 1));
  if (chTitle) {
    const shortTitle = chTitle.split(/\s+/).slice(0, 3).join(" ");
    return `المحطة ${chNum}: ${shortTitle}`;
  }
  if (fallbackStation) return fallbackStation;
  const defaults = ["الفخ", "الدليل", "الآلية", "المثال", "الحسم"];
  return `المحطة ${chNum}: ${defaults[(chNum - 1) % defaults.length]}`;
}

export function hasNumericStatCue(scene: VideoSceneSpec): boolean {
  if (scene.statData && (scene.statData.value !== undefined || scene.statData.to !== undefined || scene.statData.target !== undefined)) {
    return true;
  }
  if (scene.kineticAccent?.type === "counter" && typeof scene.kineticAccent.to === "number" && scene.kineticAccent.to !== 0) {
    return true;
  }
  if (scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) {
    return true;
  }
  const txt = String(scene.display_text || scene.displayText || "");
  return /\b\d+(?:[.,]\d+)?\s*(?:%|٪|x|X|×|\$|€|سنة|عام|يوم|ساعة|مليون|ألف)?/.test(txt);
}

export function hasLocationOrHistoricalCue(scene: VideoSceneSpec): boolean {
  const txt = [
    scene.display_text || scene.displayText || "",
    scene.literal_prop_prompt || "",
    scene.broll_query || "",
    scene.chapterTitle || "",
  ].join(" ");
  return /(?:1[5-9]\d{2}|20[0-2]\d|أمستردام|هارلم|لندن|باريس|نيويورك|طوكيو|القاهرة|روما|أثينا|بغداد|أوروبا|أمريكا|خريطة|موقع|رحلة|مقر|amsterdam|london|paris|rome|athens|harlem|map|city|harbor)/i.test(
    txt,
  );
}

export function resolveSceneMediaUrls(scene: VideoSceneSpec): {
  cutoutUrl: string | null;
  bgBlurUrl: string | null;
  videoUrl: string | null;
  mediaUrl: string | null;
} {
  const customUrl = String(scene.custom_override_url || "").trim() || null;
  const isCustomVideo =
    customUrl !== null &&
    (scene.custom_override_type === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(customUrl));

  const payloadMedia = (scene.visual_payload || {}) as Record<string, unknown>;
  const beatPayload = (scene.motion_beats?.[0]?.visual_payload || {}) as Record<string, unknown>;

  const pick = (...vals: unknown[]): string | null => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim().length > 0) return v.trim();
    }
    return null;
  };

  const cutoutUrl =
    !isCustomVideo && customUrl && /\.png(?:[?#]|$)/i.test(customUrl)
      ? customUrl
      : pick(scene.cutout_url, payloadMedia.cutout_url, beatPayload.cutout_url);

  const bgBlurUrl = pick(scene.bg_blur_url, payloadMedia.bg_blur_url, beatPayload.bg_blur_url);

  const videoUrl = isCustomVideo
    ? customUrl
    : pick(
        scene.video_url,
        scene.videoUrl,
        scene.backgroundVideo,
        scene.brollUrl,
        payloadMedia.video_url,
        payloadMedia.videoUrl,
        beatPayload.video_url,
        beatPayload.videoUrl,
      );

  const mediaUrl =
    !isCustomVideo && customUrl
      ? customUrl
      : pick(
          scene.mediaPath,
          scene.imageUrl,
          scene.mediaUrl,
          scene.photoUrl,
          scene.backgroundImage,
          payloadMedia.media_url,
          payloadMedia.mediaUrl,
          beatPayload.media_url,
          beatPayload.mediaUrl,
        );

  return { cutoutUrl, bgBlurUrl, videoUrl, mediaUrl };
}

/**
 * Selects the specialized Dark Paper-Collage stage component for a scene beat.
 * Strictly guarantees NO blank text-only dot-matrix dead screens.
 */
export function selectCollageStageKind(
  scene: VideoSceneSpec,
  sceneIndex: number,
  beatIndex = 0,
): CollageStageKind {
  const { cutoutUrl, videoUrl } = resolveSceneMediaUrls(scene);
  const rawMode = String(scene.collage_visual_mode || scene.visual_mode || "").trim().toLowerCase();
  const tpl = String(scene.template || "").trim().toLowerCase();

  // First honor explicit Step 2 media availability on alternating fast beats
  if (beatIndex === 0) {
    if ((rawMode === "broll_video" || videoUrl) && videoUrl) return "broll_video";
    if ((rawMode === "cutout_prop" || cutoutUrl) && cutoutUrl) return "cutout_prop";
    if (tpl === "stat_timeline" || tpl === "comparison" || tpl === "animated_data_visual") {
      return "data_hud";
    }
    if (tpl === "document_highlighter" || tpl === "peak_quote" || tpl === "book_reveal" || scene.quoteText) {
      return "archival_doc";
    }
    if (tpl === "pause_dossier" || tpl === "practical" || (scene.dossier_items && scene.dossier_items.length > 0)) {
      return "investigation_board";
    }
    if (sceneIndex % 4 === 1 && hasNumericStatCue(scene)) return "data_hud";
    if (sceneIndex % 3 === 1) return "archival_doc";
    if (sceneIndex % 3 === 2) return "investigation_board";
    return "cutout_prop";
  }

  // Subsequent 3.5s-4.5s sub-beats rotate cleanly across live collage stages
  const rotation: CollageStageKind[] = [];
  if (cutoutUrl) rotation.push("cutout_prop");
  if (videoUrl) rotation.push("broll_video");
  rotation.push("archival_doc", "investigation_board");
  if (hasNumericStatCue(scene)) rotation.push("data_hud");

  return rotation[(sceneIndex + beatIndex) % rotation.length] ?? "archival_doc";
}

export function resolveCollageTransition(
  scene: VideoSceneSpec | undefined,
  beatGlobalIdx: number,
  prev: CollageTransitionKind | null,
): CollageTransitionKind {
  if (beatGlobalIdx <= 0) return "zoom_punch";
  const raw = String(scene?.transition || "").trim().toLowerCase();
  let next: CollageTransitionKind;
  if (raw === "punch_zoom" || raw === "zoom_punch") {
    next = "zoom_punch";
  } else if (raw === "whip_pan") {
    next = "whip_pan";
  } else if (beatGlobalIdx % 3 === 2) {
    next = "zoom_out_grid";
  } else {
    next = beatGlobalIdx % 2 === 1 ? "whip_pan" : "zoom_punch";
  }
  if (next === prev) {
    const seq: CollageTransitionKind[] = ["whip_pan", "zoom_punch", "zoom_out_grid"];
    return seq[(seq.indexOf(next) + 1) % seq.length];
  }
  return next;
}

/**
 * Splits episode scenes into crisp 3.5s–4.5s visual collage beats on the infinite canvas.
 */
export function buildCollageBeatTimeline(
  scenes: ReadonlyArray<VideoSceneSpec>,
  timings: Pick<VideoTimings, "scenes">,
  fps: number,
  durationInFrames: number,
): CollageBeatSlice[] {
  const safeFps = Math.max(1, fps);
  const timingMap = new Map(timings.scenes.map((s) => [s.sceneId, s]));
  const totalEstimated = Math.max(
    1,
    scenes.reduce((sum, s) => sum + (s.estimatedDurationSec ?? 4.0), 0),
  );

  const slices: CollageBeatSlice[] = [];
  let cursorFrame = 0;
  let lastTransition: CollageTransitionKind | null = null;
  let lastStation = "";

  scenes.forEach((scene, sceneIdx) => {
    const found = timingMap.get(scene.id);
    const isLastScene = sceneIdx === scenes.length - 1;
    const startFrame = found ? found.startFrame : cursorFrame;
    const nextFound = scenes[sceneIdx + 1] ? timingMap.get(scenes[sceneIdx + 1].id) : undefined;
    const endFrame = isLastScene
      ? Math.max(startFrame + 1, durationInFrames)
      : nextFound
        ? Math.max(startFrame + 1, nextFound.startFrame)
        : found
          ? Math.max(startFrame + 1, found.endFrame)
          : Math.min(
              durationInFrames,
              Math.max(
                startFrame + Math.round(safeFps * 2),
                Math.round(startFrame + ((scene.estimatedDurationSec ?? 4.0) / totalEstimated) * durationInFrames),
              ),
            );
    cursorFrame = endFrame;

    const totalDurFrames = Math.max(1, endFrame - startFrame);
    const sceneDurSec = totalDurFrames / safeFps;
    // Strict 3.5s–4.5s beat pacing: subdivide scenes longer than 5.2s
    const subCount = sceneDurSec > 5.2 ? Math.max(2, Math.round(sceneDurSec / 4.0)) : 1;
    const urls = resolveSceneMediaUrls(scene);
    const accent = resolveAccentHex(scene, sceneIdx);
    const stationLabel = resolveStationLabel(scene, sceneIdx, scenes.length, lastStation || undefined);
    lastStation = stationLabel;
    const highlightWords = extractHighlightWords(scene);
    const stampRaw = scene.stamp_text ?? scene.stampText ?? null;
    const stampText = typeof stampRaw === "string" && stampRaw.trim().length > 0 ? stampRaw.trim() : null;

    for (let bi = 0; bi < subCount; bi += 1) {
      const bStart = startFrame + Math.round((bi / subCount) * totalDurFrames);
      const bEnd = bi === subCount - 1 ? endFrame : startFrame + Math.round(((bi + 1) / subCount) * totalDurFrames);
      const transitionKind = resolveCollageTransition(scene, slices.length, lastTransition);
      lastTransition = transitionKind;

      slices.push({
        id: `${scene.id}-b${bi}`,
        scene,
        sceneIndex: sceneIdx,
        beatIndex: bi,
        startFrame: bStart,
        endFrame: Math.max(bStart + 1, bEnd),
        durationFrames: Math.max(1, bEnd - bStart),
        stageKind: selectCollageStageKind(scene, sceneIdx, bi),
        transitionKind,
        accent,
        stationLabel,
        highlightWords,
        stampText: bi === 0 ? stampText : null,
        cutoutUrl: urls.cutoutUrl,
        bgBlurUrl: urls.bgBlurUrl,
        videoUrl: urls.videoUrl,
        mediaUrl: urls.mediaUrl,
        activeMotionBeat: scene.motion_beats?.[bi] ?? scene.motion_beats?.[0],
      });
    }
  });

  return slices;
}

export function shouldUseDarkPaperCollage(scenes: ReadonlyArray<VideoSceneSpec>): boolean {
  if (!Array.isArray(scenes) || scenes.length === 0) return false;
  return true;
}
