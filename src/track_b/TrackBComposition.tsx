import React from "react";
import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from "remotion";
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
import { EditorialFallbackScene, ThumbnailStill } from "./components/MvpScenes";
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

const SceneRenderer: React.FC<{
  scene: VisualSceneNode;
  chapterOriginFrame: number;
  amplitudeEnvelope: number[];
  assetBaseUrl?: string;
}> = ({ scene, chapterOriginFrame, amplitudeEnvelope, assetBaseUrl }) => {
  const localFrame = useCurrentFrame();
  const fonts = loadEditorialFonts();
  const theme = useTrackBTheme();
  const shardLocalFrame = scene.start_frame - chapterOriginFrame + localFrame;
  const rawAmplitude =
    amplitudeEnvelope[shardLocalFrame] ??
    amplitudeEnvelope[scene.start_frame + localFrame] ??
    0;
  const amplitude = clampNum(rawAmplitude, 0, 1);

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
  const theme = resolveTrackBTheme(visualIr?.config?.channel_profile, themePalette);
  const allScenes = visualIr?.scenes ?? [];
  const activeScenes =
    chapterIndex !== null && chapterIndex !== undefined
      ? allScenes.filter((s) => s.chapter_index === chapterIndex)
      : allScenes;

  const chapterOriginFrame = activeScenes.length > 0 ? activeScenes[0].start_frame : 0;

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
        {activeScenes.map((scene) => (
          <Sequence
            key={scene.scene_id}
            from={Math.max(0, scene.start_frame - chapterOriginFrame)}
            durationInFrames={Math.max(1, scene.duration_frames)}
          >
            <SceneRenderer
              scene={scene}
              chapterOriginFrame={chapterOriginFrame}
              amplitudeEnvelope={amplitudeEnvelope}
              assetBaseUrl={assetBaseUrl}
            />
          </Sequence>
        ))}
      </AbsoluteFill>
    </TrackBThemeProvider>
  );
};

export const TrackBThumbnail: React.FC<TrackBThumbnailProps> = ({ blueprint, topic }) => {
  return <ThumbnailStill blueprint={blueprint} topic={topic} />;
};
