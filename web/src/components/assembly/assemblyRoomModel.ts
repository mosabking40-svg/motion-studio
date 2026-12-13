import type {
  EpisodeStatus,
  Platform,
  SceneFocalPoint,
  SceneSpec,
  ScriptJson,
  TimelineMapEntry,
} from "../../types";
import type {
  AtharEpisode,
  CriticAppliedRepair,
  CriticCouncilReportRow,
} from "../../types/atharStudio";

export type AssetGuardBadge = "OK" | "Clean Type";

export interface AssemblySceneItem {
  index: number;
  id: string;
  sceneNumber: number;
  title: string;
  subtitleText: string;
  cardHeadline: string;
  cardBullets: string[];
  techniqueId: string;
  confidenceScore: number;
  confidenceExplicit: boolean;
  selectionReason: string;
  assetGuardBadge: AssetGuardBadge;
  assetGuardReason: string;
  isCleanTypography: boolean;
  imageUrl: string | null;
  focalPoint: SceneFocalPoint | null;
  focalPointExplicit: boolean;
  objectPosition: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  surgicalRepairs: CriticAppliedRepair[];
  isStreamingStage: boolean;
}

export interface TimelineRulerTick {
  timeSec: number;
  label: string;
  leftPct: number;
}

export interface AssemblyTimelineModel {
  episodeTitle: string;
  fileBadge: string;
  aspectRatio: "9:16" | "16:9";
  fps: number;
  totalDurationSec: number;
  scenes: AssemblySceneItem[];
  rulerTicks: TimelineRulerTick[];
  audioWaveformBars: number[];
  isStreamingPartial: boolean;
  isInProgress: boolean;
  videoInlineUrl: string | null;
  videoDownloadUrl: string | null;
  globalRepairs: CriticAppliedRepair[];
}

const BANNED_MEDIA_RE = new RegExp(
  "\\u{1F464}|avatar[-_ ]?placeholder|default[-_ ]?user|fallback[-_ ]?motif|procedural[-_ ]?svg",
  "iu",
);

export function formatAtharFileBadge(
  fileNumber: number | null | undefined,
  slug: string | null | undefined,
): string {
  if (typeof fileNumber === "number" && Number.isInteger(fileNumber) && fileNumber > 0) {
    return `ملف أثر #${String(fileNumber).padStart(3, "0")}`;
  }
  const cleanSlug = (slug || "").trim();
  return cleanSlug ? `#${cleanSlug.slice(-8)}` : "ملف أثر";
}

export function buildInlineVideoUrl(rawUrl: string | null | undefined, slug: string): string | null {
  const clean = (rawUrl || "").trim();
  if (!clean) return null;
  if (/^https:\/\/github\.com\/mosabking40-svg\/motion-studio\/releases\/download\//i.test(clean)) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(slug || "athar")}&ext=mp4&inline=1`;
  }
  return clean;
}

export function buildEpisodeDownloadUrl(rawUrl: string | null | undefined, slug: string): string | null {
  const clean = (rawUrl || "").trim();
  if (!clean) return null;
  if (
    /^https:\/\/github\.com\/mosabking40-svg\/motion-studio\/releases\/download\//i.test(clean) ||
    /\.supabase\.co\/storage\/v1\/object\/public\//i.test(clean)
  ) {
    return `/api/download?url=${encodeURIComponent(clean)}&name=${encodeURIComponent(slug || "athar")}&ext=mp4`;
  }
  return clean;
}

function normalizeDisplayAssetUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || BANNED_MEDIA_RE.test(trimmed)) return null;
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith("public/")) {
    return `/${trimmed.slice("public/".length)}`;
  }
  return trimmed;
}

export function resolveSceneImageUrl(
  scene: Partial<SceneSpec> | null | undefined,
  timelineEntry?: TimelineMapEntry | null,
): string | null {
  if (!scene) return normalizeDisplayAssetUrl(timelineEntry?.image_asset_path);
  const assetUrl = Array.isArray(scene.assets)
    ? scene.assets
        .map((a) => a?.url || a?.source_url || a?.localPath)
        .find((v) => Boolean(normalizeDisplayAssetUrl(v)))
    : null;

  const candidates: Array<unknown> = [
    scene.customMediaDataUrl,
    scene.selectedMediaUrl,
    scene.mediaUrl,
    scene.imageUrl,
    scene.photoUrl,
    scene.backgroundImage,
    scene.visual_payload?.mediaUrl,
    scene.mediaPath,
    scene.localPath,
    scene.asset_ref,
    scene.assetRef,
    scene.backgroundAsset,
    assetUrl,
    timelineEntry?.image_asset_path,
  ];
  for (const cand of candidates) {
    const valid = normalizeDisplayAssetUrl(cand);
    if (valid) return valid;
  }
  return null;
}

function clampCoord(val: number): number {
  return Math.round(Math.max(0, Math.min(100, val)) * 10) / 10;
}

export function resolveSceneFocalPoint(
  scene: Partial<SceneSpec> | null | undefined,
  hasImage: boolean,
): { focalPoint: SceneFocalPoint | null; explicit: boolean } {
  if (scene) {
    const assetFp = Array.isArray(scene.assets)
      ? scene.assets.find(
          (a) =>
            a?.focalPoint &&
            typeof a.focalPoint.x === "number" &&
            typeof a.focalPoint.y === "number",
        )?.focalPoint
      : null;

    const candidates = [
      scene.focalPoint,
      scene.focal_point,
      scene.visual_payload?.focalPoint,
      scene.asset_guard?.focal_point,
      assetFp,
    ];
    for (const cand of candidates) {
      if (
        cand &&
        typeof cand.x === "number" &&
        Number.isFinite(cand.x) &&
        typeof cand.y === "number" &&
        Number.isFinite(cand.y)
      ) {
        return {
          focalPoint: { x: clampCoord(cand.x), y: clampCoord(cand.y) },
          explicit: true,
        };
      }
    }
  }
  if (hasImage) {
    return {
      focalPoint: { x: 50, y: 36 },
      explicit: false,
    };
  }
  return { focalPoint: null, explicit: false };
}

export function formatFocalObjectPosition(focalPoint: SceneFocalPoint | null | undefined): string {
  if (!focalPoint) return "50% 50%";
  return `${clampCoord(focalPoint.x)}% ${clampCoord(focalPoint.y)}%`;
}

export function extractSceneCardBullets(scene: Partial<SceneSpec> | null | undefined): string[] {
  if (!scene) return [];
  const rawLists = [
    scene.card_text,
    scene.steps,
    scene.dossier_items,
    scene.items,
    scene.bullets,
    scene.list_items,
  ];
  for (const entry of rawLists) {
    if (Array.isArray(entry)) {
      const cleaned = entry.map((x) => String(x || "").trim()).filter(Boolean);
      if (cleaned.length > 0) return cleaned;
    }
    if (typeof entry === "string" && entry.trim()) {
      return entry
        .split(/\r?\n|•/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (typeof scene.quoteText === "string" && scene.quoteText.trim()) {
    return [scene.quoteText.trim()];
  }
  return [];
}

export function getSceneSurgicalRepairs(
  criticReport: CriticCouncilReportRow | null | undefined,
  sceneIndex: number,
  sceneId?: string | null,
): CriticAppliedRepair[] {
  const repairs = Array.isArray(criticReport?.applied_repairs)
    ? criticReport!.applied_repairs
    : [];
  const cleanId = (sceneId || "").trim().toLowerCase();
  const pathRe = new RegExp(`/scenes/${sceneIndex}(?:/|$)`);

  return repairs.filter((rep) => {
    if (!rep || typeof rep !== "object") return false;
    if (typeof rep.scene_index === "number" && rep.scene_index === sceneIndex) {
      return true;
    }
    if (typeof rep.scene_id === "string" && cleanId) {
      if (rep.scene_id.trim().toLowerCase() === cleanId) return true;
    }
    if (typeof rep.path === "string" && pathRe.test(rep.path)) {
      return true;
    }
    return false;
  });
}

export function formatTimecode(seconds: number, fps = 30): string {
  const safeSec = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
  const mins = Math.floor(safeSec / 60);
  const wholeSecs = Math.floor(safeSec % 60);
  const tenths = Math.min(9, Math.floor((safeSec - Math.floor(safeSec)) * 10 + 1e-6));
  const frame = Math.max(0, Math.round(safeSec * fps));
  return `${String(mins).padStart(2, "0")}:${String(wholeSecs).padStart(2, "0")}.${tenths} • F${frame}`;
}

export function formatRulerTickLabel(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function clampPlayheadTime(timeSec: number, totalDurationSec: number): number {
  const safeTotal = Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : 1;
  if (!Number.isFinite(timeSec) || timeSec < 0) return 0;
  if (timeSec > safeTotal) return safeTotal;
  return timeSec;
}

export function resolveSceneAtTime(
  scenes: AssemblySceneItem[],
  timeSec: number,
): { index: number; scene: AssemblySceneItem | null } {
  if (!scenes.length) return { index: 0, scene: null };
  const safeT = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i];
    if (safeT >= sc.startSec && safeT < sc.endSec) {
      return { index: i, scene: sc };
    }
  }
  if (safeT >= scenes[scenes.length - 1].startSec) {
    return { index: scenes.length - 1, scene: scenes[scenes.length - 1] };
  }
  return { index: 0, scene: scenes[0] };
}

function buildAudioWaveform(
  scenes: AssemblySceneItem[],
  totalDurationSec: number,
  barCount = 72,
): number[] {
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const t = ((i + 0.5) / barCount) * totalDurationSec;
    const { scene } = resolveSceneAtTime(scenes, t);
    const textWeight = scene
      ? Math.min(1, Math.max(0.25, scene.subtitleText.length / 80))
      : 0.45;
    const wave =
      0.38 +
      0.32 * Math.abs(Math.sin(i * 0.62 + textWeight * 2.1)) +
      0.24 * Math.abs(Math.cos(i * 1.18));
    bars.push(Math.round(Math.min(1, wave * (0.65 + textWeight * 0.45)) * 100));
  }
  return bars;
}

function buildRulerTicks(totalDurationSec: number): TimelineRulerTick[] {
  const safeTotal = Math.max(1, totalDurationSec);
  const step =
    safeTotal <= 16 ? 2 : safeTotal <= 45 ? 5 : safeTotal <= 120 ? 10 : safeTotal <= 300 ? 30 : 60;
  const ticks: TimelineRulerTick[] = [];
  for (let t = 0; t <= safeTotal; t += step) {
    ticks.push({
      timeSec: t,
      label: formatRulerTickLabel(t),
      leftPct: Math.min(100, (t / safeTotal) * 100),
    });
  }
  if (ticks.length === 0 || ticks[ticks.length - 1].timeSec < safeTotal - 0.5) {
    ticks.push({
      timeSec: safeTotal,
      label: formatRulerTickLabel(safeTotal),
      leftPct: 100,
    });
  }
  return ticks;
}

function resolveStatusLabelInProgress(status: EpisodeStatus | undefined): boolean {
  return status === "drafting" || status === "rendering" || status === "script_ready";
}

export function buildAssemblyTimelineModel(options: {
  episodeId: string;
  episode: AtharEpisode | null;
  scriptJson: ScriptJson | null;
  criticReport: CriticCouncilReportRow | null;
}): AssemblyTimelineModel {
  const { episodeId, episode, scriptJson, criticReport } = options;

  const platform: Platform = episode?.platform || scriptJson?.platform || "tiktok";
  const aspectRatio: "9:16" | "16:9" = platform === "youtube" ? "16:9" : "9:16";
  const fileNum = episode?.file_number ?? scriptJson?.file_number ?? null;
  const slug = episode?.slug || scriptJson?.slug || episodeId || "athar";
  const fileBadge = formatAtharFileBadge(fileNum, slug);
  const episodeTitle =
    episode?.title || scriptJson?.title || episode?.user_prompt || "غرفة المونتاج الحية";

  const fps =
    typeof scriptJson?.fps === "number" && scriptJson.fps > 0 ? scriptJson.fps : 30;
  const rawScenes = Array.isArray(scriptJson?.scenes) ? scriptJson!.scenes : [];
  const timelineMap: TimelineMapEntry[] = Array.isArray(episode?.timeline_map)
    ? episode!.timeline_map!
    : Array.isArray(scriptJson?.timeline_map)
      ? scriptJson!.timeline_map!
      : [];

  const isInProgress = resolveStatusLabelInProgress(episode?.status);
  const videoInlineUrl = episode?.video_url ? buildInlineVideoUrl(episode.video_url, slug) : null;
  const videoDownloadUrl = episode?.video_url ? buildEpisodeDownloadUrl(episode.video_url, slug) : null;

  // Map repairs by scene so global repairs can also be surfaced separately
  const allRepairs = Array.isArray(criticReport?.applied_repairs)
    ? criticReport!.applied_repairs
    : [];
  const matchedRepairObjects = new Set<CriticAppliedRepair>();

  // Partial/In-Progress Fallback: zero scenes AND zero timeline entries
  if (rawScenes.length === 0 && timelineMap.length === 0) {
    const totalDurationSec = Math.max(
      episode?.actual_duration_sec || episode?.target_duration_sec || 28,
      12,
    );
    const stageCount = 4;
    const segDur = totalDurationSec / stageCount;
    const stageTitles =
      episode?.status === "rendering"
        ? [
            "مرحلة 01 · تثبيت السكربت والملف الصوتي",
            "مرحلة 02 · فحص الأصول وبؤر الوجوه",
            "مرحلة 03 · تحكيم مجلس النقّاد 3×3",
            "مرحلة 04 · الرندر السحابي النهائي",
          ]
        : [
            "مرحلة 01 · صيد الفكرة والمصادر",
            "مرحلة 02 · التوزيع الدلالي للمشاهد",
            "مرحلة 03 · بناء الطبقات والنصوص",
            "مرحلة 04 · التجهيز للرندر السحابي",
          ];

    const streamingScenes: AssemblySceneItem[] = stageTitles.map((title, idx) => {
      const startSec = Number((idx * segDur).toFixed(2));
      const endSec = Number(((idx + 1) * segDur).toFixed(2));
      const sceneId = `Stage0${idx + 1}`;
      const surgicalRepairs = getSceneSurgicalRepairs(criticReport, idx, sceneId);
      surgicalRepairs.forEach((r) => matchedRepairObjects.add(r));
      return {
        index: idx,
        id: sceneId,
        sceneNumber: idx + 1,
        title,
        subtitleText:
          episode?.user_prompt || "جاري تجميع النصوص والمشاهد من خط الإنتاج الحي...",
        cardHeadline: title,
        cardBullets: ["تزامن مباشر مع GitHub Actions", "مراقبة فحص الجودة والتوقيت"],
        techniqueId: "clean_typography",
        confidenceScore: 0.85,
        confidenceExplicit: false,
        selectionReason:
          episode?.status === "rendering"
            ? "حلقة قيد الرندر — بث مباشر لحالة التجميع المرحلي"
            : "الستوريبورد قيد الإنشاء — عرض البث المرحلي الأولي",
        assetGuardBadge: "Clean Type",
        assetGuardReason: "بانتظار اكتمال أصول المشاهد",
        isCleanTypography: true,
        imageUrl: null,
        focalPoint: null,
        focalPointExplicit: false,
        objectPosition: "50% 50%",
        startSec,
        endSec,
        durationSec: Number((endSec - startSec).toFixed(2)),
        surgicalRepairs,
        isStreamingStage: true,
      };
    });

    return {
      episodeTitle,
      fileBadge,
      aspectRatio,
      fps,
      totalDurationSec,
      scenes: streamingScenes,
      rulerTicks: buildRulerTicks(totalDurationSec),
      audioWaveformBars: buildAudioWaveform(streamingScenes, totalDurationSec),
      isStreamingPartial: true,
      isInProgress: true,
      videoInlineUrl,
      videoDownloadUrl,
      globalRepairs: allRepairs.filter((r) => !matchedRepairObjects.has(r)),
    };
  }

  // Build full or partially populated scene sequence
  const sourceEntries: Array<{ scene: Partial<SceneSpec>; timeline?: TimelineMapEntry | null }> =
    rawScenes.length > 0
      ? rawScenes.map((sc, idx) => {
          const tm =
            timelineMap.find(
              (entry) =>
                (entry.scene_id && sc.id && entry.scene_id === sc.id) ||
                entry.scene_index === idx,
            ) || null;
          return { scene: sc, timeline: tm };
        })
      : timelineMap.map((tm) => ({
          scene: {
            id: tm.scene_id || `Scene${String(tm.scene_index + 1).padStart(2, "0")}`,
            template: tm.template,
            hookHeadline: tm.visual_headline,
            displayText: tm.narration_text,
            spokenText: tm.narration_text,
            mediaPath: tm.image_asset_path,
          },
          timeline: tm,
        }));

  // Infer frame rate for frame-based scene timings when scriptJson.fps isn't explicit
  const inferredFrameFps =
    typeof scriptJson?.fps === "number" && scriptJson.fps > 0 ? scriptJson.fps : 60;

  let cursorSec = 0;
  let hasExplicitTiming = false;
  const prelimScenes = sourceEntries.map(({ scene, timeline }, idx) => {
    const id = scene.id || scene.scene_id || `Scene${String(idx + 1).padStart(2, "0")}`;
    let startSec = cursorSec;
    let endSec = cursorSec;

    if (
      timeline &&
      typeof timeline.start_ms === "number" &&
      typeof timeline.end_ms === "number" &&
      timeline.end_ms > timeline.start_ms
    ) {
      startSec = timeline.start_ms / 1000;
      endSec = timeline.end_ms / 1000;
      hasExplicitTiming = true;
    } else if (
      typeof scene.startFrame === "number" &&
      typeof (scene.durationFrames ?? scene.duration_frames) === "number"
    ) {
      const df = Number(scene.durationFrames ?? scene.duration_frames);
      startSec = Math.max(0, scene.startFrame / inferredFrameFps);
      endSec = startSec + Math.max(0.5, df / inferredFrameFps);
      hasExplicitTiming = true;
    } else {
      const est =
        typeof scene.estimatedDurationSec === "number" && scene.estimatedDurationSec > 0
          ? scene.estimatedDurationSec
          : 4.0;
      startSec = cursorSec;
      endSec = cursorSec + est;
    }

    cursorSec = Math.max(cursorSec, endSec);

    const rawImage = resolveSceneImageUrl(scene, timeline);
    const guardRejected =
      scene.asset_guard_passed === false ||
      scene.asset_guard?.passed === false ||
      scene.rejected_fallback === "clean_typography" ||
      scene.technique_id === "clean_typography";
    const imageUrl = guardRejected && scene.technique_id === "clean_typography" ? null : rawImage;
    const isCleanTypography = guardRejected || !imageUrl;
    const assetGuardBadge: AssetGuardBadge = isCleanTypography ? "Clean Type" : "OK";
    const assetGuardReason =
      scene.asset_guard?.reason ||
      (isCleanTypography
        ? "Clean Typography Safe Plate (نص تحريري نقي)"
        : "Asset Guard OK · سطوع وتباين وإطار موثق");

    const { focalPoint, explicit: focalPointExplicit } = resolveSceneFocalPoint(
      scene,
      Boolean(imageUrl),
    );
    const objectPosition = formatFocalObjectPosition(focalPoint);

    const techniqueId =
      scene.technique_id ||
      (isCleanTypography ? "clean_typography" : scene.template || scene.archetype || "noir_broll");
    const confidenceExplicit =
      typeof scene.confidence_score === "number" && Number.isFinite(scene.confidence_score);
    const confidenceScore = confidenceExplicit
      ? Math.max(0, Math.min(1, Number(scene.confidence_score)))
      : isCleanTypography
        ? 0.82
        : 0.88;
    const selectionReason =
      scene.selection_reason ||
      (isCleanTypography
        ? "لوحة تايبوغرافي تحريرية آمنة عالية التباين"
        : `تطابق دلالي مع أسلوب ${techniqueId}`);

    const cardHeadline =
      scene.hookHeadline ||
      scene.headline ||
      scene.cardHeadline ||
      scene.secondaryText ||
      timeline?.visual_headline ||
      `المشهد ${idx + 1}`;
    const cardBullets = extractSceneCardBullets(scene);
    const subtitleText =
      scene.displayText ||
      scene.narration_text ||
      scene.narration ||
      scene.spokenText ||
      timeline?.narration_text ||
      cardHeadline;

    const surgicalRepairs = getSceneSurgicalRepairs(criticReport, idx, id);
    surgicalRepairs.forEach((r) => matchedRepairObjects.add(r));

    return {
      index: idx,
      id,
      sceneNumber: idx + 1,
      title: cardHeadline,
      subtitleText,
      cardHeadline,
      cardBullets,
      techniqueId,
      confidenceScore,
      confidenceExplicit,
      selectionReason,
      assetGuardBadge,
      assetGuardReason,
      isCleanTypography,
      imageUrl,
      focalPoint,
      focalPointExplicit,
      objectPosition,
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      durationSec: Number(Math.max(0.5, endSec - startSec).toFixed(2)),
      surgicalRepairs,
      isStreamingStage: false,
    };
  });

  // Align totalDurationSec to actual_duration_sec when available and timings were estimated
  const explicitEpisodeDur =
    typeof episode?.actual_duration_sec === "number" && episode.actual_duration_sec > 0
      ? episode.actual_duration_sec
      : typeof scriptJson?.probedAudioDurationSec === "number" && scriptJson.probedAudioDurationSec > 0
        ? scriptJson.probedAudioDurationSec
        : typeof scriptJson?.audioDurationSec === "number" && scriptJson.audioDurationSec > 0
          ? scriptJson.audioDurationSec
          : null;

  let scenes = prelimScenes;
  if (!hasExplicitTiming && explicitEpisodeDur && cursorSec > 0) {
    const scale = explicitEpisodeDur / cursorSec;
    let scaledCursor = 0;
    scenes = prelimScenes.map((sc, idx) => {
      const dur = idx === prelimScenes.length - 1
        ? Math.max(0.5, explicitEpisodeDur - scaledCursor)
        : Math.max(0.5, sc.durationSec * scale);
      const startSec = Number(scaledCursor.toFixed(2));
      const endSec = Number((scaledCursor + dur).toFixed(2));
      scaledCursor = endSec;
      return {
        ...sc,
        startSec,
        endSec,
        durationSec: Number((endSec - startSec).toFixed(2)),
      };
    });
    cursorSec = scaledCursor;
  }

  const totalDurationSec = Number(
    Math.max(cursorSec, explicitEpisodeDur || 0, 1).toFixed(2),
  );

  return {
    episodeTitle,
    fileBadge,
    aspectRatio,
    fps,
    totalDurationSec,
    scenes,
    rulerTicks: buildRulerTicks(totalDurationSec),
    audioWaveformBars: buildAudioWaveform(scenes, totalDurationSec),
    isStreamingPartial: false,
    isInProgress,
    videoInlineUrl,
    videoDownloadUrl,
    globalRepairs: allRepairs.filter((r) => !matchedRepairObjects.has(r)),
  };
}
