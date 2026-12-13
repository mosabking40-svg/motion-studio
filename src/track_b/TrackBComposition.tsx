import React from "react";
import { AbsoluteFill, Sequence, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import {
  AtmosphereStage,
  EditorialLowerThird,
  FullBleedBreatherScene,
} from "../visual_engine/atmosphere";
import {
  enforceSpatialBalanceSlot,
  getExitChoreographyStyle,
  getMicroStaggerFrames,
  resolveKeywordTriggerFrame,
} from "../visual_engine/choreography";
import { getTemplateById, isValidTemplateId } from "../visual_engine/registry";
import { TemplateRenderer } from "../visual_engine/TemplateRenderer";
import { ThumbnailComposition } from "../visual_engine/ThumbnailComposition";
import type {
  ChannelVisualDNA,
  TemplateLayoutSlot,
  VisualScenePayload,
} from "../visual_engine/types";
import {
  AnimatedStatCounter,
  ChapterDivider,
  ContrastCallout,
  DataBarChart,
  FocusChecklist,
  HighlightedDocument,
  KineticTitleCard,
  LineTrendGraph,
  MindMapDiagram,
  ProcessSteps,
  QuoteSpotlight,
  SplitComparison,
  SummaryTakeawayCard,
  TimelineFlow,
} from "./components/BroadcastScenes";
import { EditorialFallbackScene } from "./components/MvpScenes";
import { TrackBThemeProvider, useTrackBTheme } from "./theme";
import {
  type TrackBDocumentaryProps,
  type TrackBThumbnailProps,
  type VisualSceneNode,
  clampNum,
  loadEditorialFonts,
  normalizeVisualComponentName,
  resolveTrackBTheme,
} from "./types";

const resolveChannelVisualDna = (slug?: string | null): ChannelVisualDNA => {
  const clean = String(slug || "").toLowerCase();
  if (clean.indexOf("curious") !== -1) {
    return "curious_minds";
  }
  if (clean.indexOf("athar") !== -1) {
    return "athar_dossier";
  }
  return "deep_psychology";
};

const resolveSceneMediaUrl = (
  assetRef: string | null,
  assetBaseUrl?: string,
): string | undefined => {
  if (!assetRef || !assetRef.trim()) {
    return undefined;
  }
  const clean = assetRef.trim();
  if (
    clean.indexOf("http://") === 0 ||
    clean.indexOf("https://") === 0 ||
    clean.indexOf("data:") === 0 ||
    clean.indexOf("blob:") === 0 ||
    clean.indexOf("file://") === 0 ||
    clean.indexOf("/") === 0
  ) {
    return clean;
  }
  const normalizedRel = clean.replace(/^\/+/, "");
  if (assetBaseUrl && assetBaseUrl.trim()) {
    const base = assetBaseUrl.trim().replace(/\/+$/, "");
    return `${base}/${normalizedRel}`;
  }
  try {
    return staticFile(normalizedRel);
  } catch {
    return `/${normalizedRel}`;
  }
};

const isInternalProductionLabel = (raw?: string | null): boolean => {
  const clean = String(raw || "").trim();
  if (!clean) return false;
  if (/^(?:ch|chapter)\d+[_-]?sc\d+(?:[_-]?p\d+)?$/i.test(clean)) return true;
  const compact = clean.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return [
    "ACADEMICAUTHORITYDOSSIER",
    "BOOKREFERENCESTAGE",
    "MYTHREALITYSPLITWIPE",
    "MYTHVSREALITYSPLITWIPE",
    "ODOMETERSHOCKSTAT",
    "HORIZONTALTIMELINESWEEP",
    "CHECKLISTEVIDENCESHEET",
  ].includes(compact);
};

const buildTemplatePayload = (
  scene: VisualSceneNode,
  assetBaseUrl?: string,
): VisualScenePayload => {
  const dp = scene.data_payload || {};
  const override = scene.visual_payload || {};
  const rawSeries = Array.isArray(dp.series)
    ? dp.series
        .filter(
          (item): item is { label?: string; value: number; alert?: boolean } =>
            Boolean(item && typeof item === "object" && typeof (item as { value?: unknown }).value === "number"),
        )
        .map((item, idx) => ({
          label: typeof item.label === "string" && item.label.trim() ? item.label : `T${idx + 1}`,
          value: item.value,
          alert: Boolean(item.alert),
        }))
    : undefined;
  const rawItems = Array.isArray(dp.items)
    ? dp.items.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : undefined;

  const rawFocal = dp.focalPoint ?? override.focalPoint;
  const focalPoint =
    rawFocal &&
    typeof rawFocal === "object" &&
    typeof (rawFocal as { x?: unknown }).x === "number" &&
    typeof (rawFocal as { y?: unknown }).y === "number"
      ? {
          x: (rawFocal as { x: number }).x,
          y: (rawFocal as { y: number }).y,
        }
      : undefined;

  const explicitCase =
    typeof dp.case_number === "string" &&
    dp.case_number.trim() &&
    !isInternalProductionLabel(dp.case_number)
      ? dp.case_number.trim()
      : "";

  const merged: VisualScenePayload = {
    headline: scene.headline,
    subheadline: scene.subtext,
    body:
      typeof dp.excerpt === "string" && dp.excerpt.trim()
        ? dp.excerpt.trim()
        : scene.subtext,
    eyebrow:
      typeof dp.promise_label === "string" && dp.promise_label.trim()
        ? dp.promise_label.trim()
        : undefined,
    quote:
      typeof dp.quote_text === "string" && dp.quote_text.trim()
        ? dp.quote_text.trim()
        : undefined,
    author:
      typeof dp.author === "string" && dp.author.trim()
        ? dp.author.trim()
        : typeof dp.attribution === "string" && dp.attribution.trim()
          ? dp.attribution.trim()
          : undefined,
    bookTitle:
      typeof dp.book_title === "string" && dp.book_title.trim()
        ? dp.book_title.trim()
        : undefined,
    sourceLabel:
      typeof dp.source_title === "string" && dp.source_title.trim()
        ? dp.source_title.trim()
        : undefined,
    mediaUrl: resolveSceneMediaUrl(scene.asset_ref, assetBaseUrl),
    focalPoint,
    items: rawItems,
    series: rawSeries,
    emphasisWord: scene.emphasis_keyword,
    chapterLabel: `CHAPTER ${String(scene.chapter_index).padStart(2, "0")}`,
    caseNumber: explicitCase,
    seed: scene.scene_id,
    ...override,
  };
  if (isInternalProductionLabel(merged.caseNumber)) {
    merged.caseNumber = "";
  }
  if (isInternalProductionLabel(merged.eyebrow)) {
    merged.eyebrow = "";
  }
  return merged;
};

const SceneRenderer: React.FC<{
  scene: VisualSceneNode;
  effectiveDurationFrames: number;
  chapterOriginFrame: number;
  amplitudeEnvelope: number[];
  assetBaseUrl?: string;
  fps: number;
  channelDna: ChannelVisualDNA;
  chapterOrdinal: number;
  totalChapters: number;
  balancedLayoutSlot: TemplateLayoutSlot;
}> = ({
  scene,
  effectiveDurationFrames,
  chapterOriginFrame,
  amplitudeEnvelope,
  assetBaseUrl,
  fps,
  channelDna,
  chapterOrdinal,
  totalChapters,
  balancedLayoutSlot,
}) => {
  const localFrame = useCurrentFrame();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const shardLocalFrame = scene.start_frame - chapterOriginFrame + localFrame;
  const rawAmplitude =
    amplitudeEnvelope[shardLocalFrame] ??
    amplitudeEnvelope[scene.start_frame + localFrame] ??
    0;
  const amplitude = clampNum(rawAmplitude, 0, 1);

  if (scene.is_breather === true) {
    const dp = scene.data_payload || {};
    const breatherQuote =
      scene.visual_payload?.quote ||
      (typeof dp.quote_text === "string" ? dp.quote_text : "") ||
      scene.headline;
    const breatherAttribution =
      scene.visual_payload?.author ||
      (typeof dp.attribution === "string" ? dp.attribution : "") ||
      scene.subtext;

    return (
      <AtmosphereStage
        emotionTone={scene.emotion_tone ?? "story"}
        isStoryMoment={scene.is_story_moment}
        showLightLeak={scene.show_light_leak}
        viewportMode="16:9"
        direction="ltr"
        seedKey={scene.scene_id}
      >
        <FullBleedBreatherScene
          quote={breatherQuote}
          attribution={breatherAttribution}
          chapterLabel={`CHAPTER ${String(scene.chapter_index).padStart(2, "0")}`}
          mediaUrl={
            scene.visual_payload?.mediaUrl ??
            resolveSceneMediaUrl(scene.asset_ref, assetBaseUrl)
          }
          viewportMode="16:9"
          direction="ltr"
          emotionTone={scene.emotion_tone ?? "story"}
          durationInFrames={Math.max(1, effectiveDurationFrames)}
        />
      </AtmosphereStage>
    );
  }

  if (scene.template_id && isValidTemplateId(scene.template_id)) {
    const payload = buildTemplatePayload(scene, assetBaseUrl);
    const sceneDuration = Math.max(1, effectiveDurationFrames);
    const stagger = getMicroStaggerFrames(fps);
    const sceneStartSec = scene.start_frame / Math.max(1, fps);
    const triggerFrame = resolveKeywordTriggerFrame(
      scene.word_timestamps,
      scene.emphasis_keyword || payload.emphasisWord,
      sceneStartSec,
      fps,
      stagger.stamp,
    );
    const exitStyle = getExitChoreographyStyle(localFrame, sceneDuration);
    const cleanCallout = isInternalProductionLabel(scene.editorial_callout)
      ? undefined
      : scene.editorial_callout;

    return (
      <AtmosphereStage
        emotionTone={scene.emotion_tone}
        isStoryMoment={scene.is_story_moment}
        showLightLeak={scene.show_light_leak}
        viewportMode="16:9"
        direction="ltr"
        seedKey={scene.scene_id}
      >
        <AbsoluteFill style={exitStyle} data-layout-slot={balancedLayoutSlot}>
          <TemplateRenderer
            templateId={scene.template_id}
            payload={payload}
            viewportMode="16:9"
            direction="ltr"
            dna={channelDna}
            durationInFrames={sceneDuration}
            showGoalGradientBar
            chapterIndex={chapterOrdinal}
            totalChapters={totalChapters}
            triggerFrame={triggerFrame}
            emotionTone={scene.emotion_tone}
            isStoryMoment={scene.is_story_moment}
            showLightLeak={scene.show_light_leak}
            editorialCallout={cleanCallout}
            embeddedInAtmosphere
          />
          <EditorialLowerThird
            phrase={
              scene.emphasis_keyword ||
              cleanCallout ||
              payload.emphasisWord
            }
            label={`CH ${String(scene.chapter_index).padStart(2, "0")}`}
            triggerFrame={triggerFrame}
            direction="ltr"
            viewportMode="16:9"
          />
        </AbsoluteFill>
      </AtmosphereStage>
    );
  }

  const zoomScale = scene.pattern_interrupt
    ? interpolate(localFrame, [0, 6], [1.035, 1.0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 1.0;

  const flashOpacity = scene.pattern_interrupt
    ? interpolate(localFrame, [0, 3, 12], [0, 0.95, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      })
    : 0;

  const canonical = normalizeVisualComponentName(scene.component);
  let content: React.ReactNode;
  switch (canonical) {
    case "KineticTitleCard":
      content = <KineticTitleCard scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "SplitComparison":
      content = <SplitComparison scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "AnimatedStatCounter":
      content = <AnimatedStatCounter scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "TimelineFlow":
      content = <TimelineFlow scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "MindMapDiagram":
      content = <MindMapDiagram scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "QuoteSpotlight":
      content = <QuoteSpotlight scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "DataBarChart":
      content = <DataBarChart scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "LineTrendGraph":
      content = <LineTrendGraph scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "HighlightedDocument":
      content = <HighlightedDocument scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "ProcessSteps":
      content = <ProcessSteps scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "ContrastCallout":
      content = <ContrastCallout scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "ChapterDivider":
      content = <ChapterDivider scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "FocusChecklist":
      content = <FocusChecklist scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    case "SummaryTakeawayCard":
      content = <SummaryTakeawayCard scene={scene} amplitude={amplitude} assetBaseUrl={assetBaseUrl} />;
      break;
    default:
      content = (
        <EditorialFallbackScene
          scene={scene}
          amplitude={amplitude}
          assetBaseUrl={assetBaseUrl}
        />
      );
      break;
  }

  return (
    <AbsoluteFill
      dir="ltr"
      style={{
        overflow: "hidden",
        transform: scene.pattern_interrupt ? `scale(${zoomScale})` : undefined,
      }}
    >
      {content}

      {scene.pattern_interrupt ? (
        <>
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: 6,
              backgroundColor: theme.gold,
              opacity: flashOpacity,
              pointerEvents: "none",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: 26,
              right: 48,
              padding: "6px 14px",
              borderRadius: 999,
              backgroundColor: theme.crimson,
              color: "#FFFFFF",
              fontFamily: fonts.mono,
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: 1.5,
              pointerEvents: "none",
            }}
          >
            KEY INSIGHT PIVOT
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
};

export const TrackBComposition: React.FC<TrackBDocumentaryProps> = ({
  visualIr,
  chapterIndex,
  amplitudeEnvelope = [],
  assetBaseUrl,
  themePalette,
}) => {
  const fonts = loadEditorialFonts();
  const { durationInFrames: compositionDurationInFrames } = useVideoConfig();
  const theme = resolveTrackBTheme(visualIr?.config?.channel_profile, themePalette);
  const allScenes = visualIr?.scenes ?? [];
  const activeScenes =
    chapterIndex !== null && chapterIndex !== undefined
      ? allScenes.filter((s) => s.chapter_index === chapterIndex)
      : allScenes;

  const chapterOriginFrame = activeScenes.length > 0 ? activeScenes[0].start_frame : 0;
  const fps = visualIr?.config?.fps ?? 30;
  const channelDna = resolveChannelVisualDna(visualIr?.config?.channel_slug);

  const contiguousFrames: Array<{ from: number; durationInFrames: number }> = [];
  let frameCursor = 0;
  for (let i = 0; i < activeScenes.length; i += 1) {
    const sc = activeScenes[i];
    const from = frameCursor;
    const baseDur = Math.max(1, sc.duration_frames);
    let dur = baseDur;
    if (i < activeScenes.length - 1) {
      const nextNaturalFrom = Math.max(from, activeScenes[i + 1].start_frame - chapterOriginFrame);
      dur = Math.max(baseDur, nextNaturalFrom - from);
    } else {
      dur = Math.max(baseDur, compositionDurationInFrames - from);
    }
    contiguousFrames.push({ from, durationInFrames: dur });
    frameCursor = from + dur;
  }

  const uniqueChapters: number[] = [];
  for (let i = 0; i < allScenes.length; i += 1) {
    if (uniqueChapters.indexOf(allScenes[i].chapter_index) === -1) {
      uniqueChapters.push(allScenes[i].chapter_index);
    }
  }
  const totalChapters = Math.max(
    1,
    visualIr?.chapters_manifest?.length ?? uniqueChapters.length,
  );

  const slotHistory: TemplateLayoutSlot[] = [];
  const balancedSlots = activeScenes.map((scene) => {
    const tpl =
      scene.template_id && isValidTemplateId(scene.template_id)
        ? getTemplateById(scene.template_id)
        : undefined;
    const chosen = enforceSpatialBalanceSlot(slotHistory, tpl?.layoutSlot);
    slotHistory.push(chosen);
    return chosen;
  });

  if (activeScenes.length === 0) {
    return (
      <TrackBThemeProvider theme={theme}>
        <AbsoluteFill
          dir="ltr"
          style={{
            backgroundColor: theme.bg,
            color: theme.textPrimary,
            fontFamily: fonts.sans,
            alignItems: "center",
            justifyContent: "center",
            fontSize: 32,
          }}
        >
          Track-B: No active scenes for chapter {String(chapterIndex ?? "all")}
        </AbsoluteFill>
      </TrackBThemeProvider>
    );
  }

  return (
    <TrackBThemeProvider theme={theme}>
      <AbsoluteFill
        dir="ltr"
        style={{
          backgroundColor: theme.bg,
          fontFamily: fonts.sans,
          overflow: "hidden",
        }}
      >
        {activeScenes.map((scene, idx) => {
          const chOrd = Math.max(0, uniqueChapters.indexOf(scene.chapter_index));
          const timing = contiguousFrames[idx] ?? {
            from: 0,
            durationInFrames: Math.max(1, scene.duration_frames),
          };
          return (
            <Sequence
              key={scene.scene_id}
              from={timing.from}
              durationInFrames={timing.durationInFrames}
            >
              <SceneRenderer
                scene={scene}
                effectiveDurationFrames={timing.durationInFrames}
                chapterOriginFrame={chapterOriginFrame}
                amplitudeEnvelope={amplitudeEnvelope}
                assetBaseUrl={assetBaseUrl}
                fps={fps}
                channelDna={channelDna}
                chapterOrdinal={chOrd}
                totalChapters={totalChapters}
                balancedLayoutSlot={balancedSlots[idx] ?? "center"}
              />
            </Sequence>
          );
        })}
      </AbsoluteFill>
    </TrackBThemeProvider>
  );
};

export const TrackBThumbnail: React.FC<TrackBThumbnailProps> = (props) => {
  return <ThumbnailComposition {...props} />;
};
