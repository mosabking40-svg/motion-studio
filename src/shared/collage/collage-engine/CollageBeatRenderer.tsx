import React from "react";
import { AbsoluteFill } from "remotion";
import type { WordTiming } from "../types";
import { CameraChoreography } from "./CameraChoreography";
import { hasLocationOrHistoricalCue, type CollageBeatSlice } from "./palette";
import { ArchivalDocStage } from "./stages/ArchivalDocStage";
import { BrollCollageStage } from "./stages/BrollCollageStage";
import { CutoutPropStage } from "./stages/CutoutPropStage";
import { InvestigationBoardStage, type BoardEvidenceCard } from "./stages/InvestigationBoardStage";
import { StampOverlay, WordSyncedDataHUD, resolveStampSlamFrame } from "./stages/WordSyncedDataHUD";

export interface CollageBeatRendererProps {
  slice: CollageBeatSlice;
  beatGlobalIndex: number;
  sceneWords: WordTiming[];
  fps: number;
  fallbackMediaUrl?: string | null;
}

function buildEvidenceCardsFromScene(slice: CollageBeatSlice, fallbackMediaUrl?: string | null): BoardEvidenceCard[] {
  const { scene } = slice;
  const cards: BoardEvidenceCard[] = [];
  const mainImg = slice.cutoutUrl || slice.mediaUrl || fallbackMediaUrl || null;

  if (scene.dossier_items && scene.dossier_items.length > 0) {
    scene.dossier_items.slice(0, 3).forEach((item, idx) => {
      cards.push({
        id: `${scene.id}-d-${idx}`,
        label: item,
        imageUrl: idx === 0 ? mainImg : null,
      });
    });
    return cards;
  }

  if (scene.steps && scene.steps.length > 0) {
    scene.steps.slice(0, 3).forEach((step, idx) => {
      cards.push({
        id: `${scene.id}-st-${idx}`,
        label: step,
        imageUrl: idx === 0 ? mainImg : null,
      });
    });
    return cards;
  }

  if (scene.comparisonData?.sideALabel && scene.comparisonData?.sideBLabel) {
    return [
      { id: `${scene.id}-a`, label: scene.comparisonData.sideALabel, subtitle: scene.comparisonData.sideAText, imageUrl: mainImg },
      { id: `${scene.id}-b`, label: scene.comparisonData.sideBLabel, subtitle: scene.comparisonData.sideBText },
    ];
  }

  const headline = String(scene.hookHeadline || scene.secondaryText || scene.station_label || "نقطة التحول").trim();
  const excerpt = String(scene.display_text || scene.displayText || scene.narration || "").trim();
  const parts = excerpt
    .split(/[،,.؛]/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 6);

  cards.push({
    id: `${scene.id}-ev-0`,
    label: headline.split(/\s+/).slice(0, 6).join(" "),
    imageUrl: mainImg,
  });
  cards.push({
    id: `${scene.id}-ev-1`,
    label: (parts[0] || excerpt).split(/\s+/).slice(0, 7).join(" "),
  });
  if (parts[1]) {
    cards.push({
      id: `${scene.id}-ev-2`,
      label: parts[1].split(/\s+/).slice(0, 6).join(" "),
    });
  }
  return cards;
}

/**
 * Renders a single 3.5s–4.5s beat slice on Athar Studio's Dark Paper-Collage Engine.
 * Dispatches cleanly across all 5 specialized collage stages + overlays `StampOverlay`
 * and optional compact `WordSyncedDataHUD` chip over live visuals.
 */
export const CollageBeatRenderer: React.FC<CollageBeatRendererProps> = ({
  slice,
  beatGlobalIndex,
  sceneWords,
  fps,
  fallbackMediaUrl,
}) => {
  const { scene } = slice;
  const displayText = String(scene.display_text || scene.displayText || scene.narration || "").trim();
  const shortPropLabel = String(scene.hookHeadline || scene.secondaryText || scene.bookTitle || "").trim() || null;
  const slamLocalFrame = slice.stampText
    ? resolveStampSlamFrame(slice.stampText, sceneWords, slice.startFrame, fps)
    : null;
  const effectiveMedia = slice.mediaUrl || fallbackMediaUrl || null;

  const renderStage = () => {
    switch (slice.stageKind) {
      case "cutout_prop":
        return (
          <CutoutPropStage
            cutoutUrl={slice.cutoutUrl}
            fallbackMediaUrl={effectiveMedia}
            bgBlurUrl={slice.bgBlurUrl}
            accent={slice.accent}
            propLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            seedIndex={beatGlobalIndex}
            isPowerHook={beatGlobalIndex === 0}
          />
        );
      case "broll_video":
        return (
          <BrollCollageStage
            videoUrl={slice.videoUrl}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            accent={slice.accent}
            plateLabel={shortPropLabel}
            durationFrames={slice.durationFrames}
            framed={beatGlobalIndex % 2 === 1}
          />
        );
      case "archival_doc":
        return (
          <ArchivalDocStage
            docTitle={scene.bookTitle || scene.dossierTag || "ملف أثر الأرشيفي"}
            excerpt={scene.quoteText || displayText}
            authorName={scene.authorName || null}
            highlightWords={slice.highlightWords}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            sourceStamp={slice.stationLabel}
            durationFrames={slice.durationFrames}
          />
        );
      case "investigation_board":
        return (
          <InvestigationBoardStage
            cards={buildEvidenceCardsFromScene(slice, effectiveMedia)}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            showMapPlate={hasLocationOrHistoricalCue(scene)}
            mapLabel={scene.chapterTitle || slice.stationLabel}
            durationFrames={slice.durationFrames}
          />
        );
      case "data_hud":
        return (
          <WordSyncedDataHUD
            statData={scene.statData}
            kineticAccent={scene.kineticAccent}
            comparisonData={scene.comparisonData}
            fallbackText={displayText}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            fallbackMediaUrl={effectiveMedia}
            cutoutUrl={slice.cutoutUrl}
            withCanvasBackdrop
            durationFrames={slice.durationFrames}
          />
        );
      default:
        return (
          <ArchivalDocStage
            docTitle="ملف أثر الأرشيفي"
            excerpt={displayText}
            highlightWords={slice.highlightWords}
            sceneWords={sceneWords}
            sceneStartFrame={slice.startFrame}
            accent={slice.accent}
            bgBlurUrl={slice.bgBlurUrl}
            durationFrames={slice.durationFrames}
          />
        );
    }
  };

  return (
    <AbsoluteFill data-collage-beat-id={slice.id} data-stage-kind={slice.stageKind}>
      <CameraChoreography
        beatIndex={beatGlobalIndex}
        transitionKind={slice.transitionKind}
        durationFrames={slice.durationFrames}
        accent={slice.accent}
        shakeFrame={slamLocalFrame}
      >
        {renderStage()}
      </CameraChoreography>

      {/* Bold Arabic Archival Stamp slammed OVER active collage visuals */}
      {slice.stampText ? (
        <StampOverlay
          stampText={slice.stampText}
          accent={slice.stampText === "حقيقة" || slice.stampText === "مؤكد" || slice.stampText === "دليل" ? "gold" : "crimson"}
          sceneWords={sceneWords}
          sceneStartFrame={slice.startFrame}
        />
      ) : null}
    </AbsoluteFill>
  );
};
