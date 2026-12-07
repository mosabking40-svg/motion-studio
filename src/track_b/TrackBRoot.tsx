import React from "react";
import { type CalculateMetadataFunction, Composition, Still } from "remotion";
import { ThumbnailComposition } from "../visual_engine/ThumbnailComposition";
import { TrackBComposition } from "./TrackBComposition";
import {
  EDITORIAL_TOKENS,
  type TrackBDocumentaryProps,
  type TrackBThumbnailProps,
} from "./types";

const DEFAULT_AMPLITUDE_ENVELOPE: number[] = Array.from({ length: 300 }, (_, i) => {
  const wave = Math.abs(Math.sin((i / 300) * Math.PI * 14));
  return Math.round((0.18 + wave * 0.62) * 1000) / 1000;
});

export const DEFAULT_TRACK_B_PROPS: TrackBDocumentaryProps = {
  chapterIndex: null,
  amplitudeEnvelope: DEFAULT_AMPLITUDE_ENVELOPE,
  visualIr: {
    schema_version: "1.2.0",
    episode_slug: "loss-aversion-mvp-preview",
    config: {
      episode_slug: "loss-aversion-mvp-preview",
      topic: "Why losing $100 hurts twice as much as winning $100",
      target_duration_sec: 105,
      fps: 30,
      width: 1920,
      height: 1080,
      crf: 20,
      voice_engine: "kokoro",
      whisper_model: "small.en",
      max_llm_retries: 2,
      max_schema_repairs: 2,
      dry_run_only: false,
    },
    total_frames: 300,
    chapter_hashes: { "1": "0".repeat(64) },
    chapters_manifest: [
      {
        chapter_index: 1,
        title: "Asymmetric Risk Curve",
        start_frame: 0,
        end_frame: 300,
        duration_frames: 300,
      },
    ],
    scenes: [
      {
        scene_id: "ch01_sc01",
        chapter_index: 1,
        component: "KineticTitleCard",
        start_frame: 0,
        duration_frames: 60,
        headline: "Why $100 Losses Sting Twice",
        subtext: "Behavioral economics exposed how risk math bends around zero.",
        data_payload: { promise_label: "2:1 Loss Asymmetry" },
        asset_ref: null,
        fallback_motif: "grid_radar",
        pattern_interrupt: false,
        max_headline_chars: 68,
        max_subtext_chars: 140,
      },
      {
        scene_id: "ch01_sc02",
        chapter_index: 1,
        component: "DataBarChart",
        start_frame: 60,
        duration_frames: 60,
        headline: "Subjective Utility Around Zero",
        subtext: "Pain falls twice as steeply below reference point",
        data_payload: {
          unit: "",
          series: [
            { label: "-$100", value: -200 },
            { label: "$0", value: 0 },
            { label: "+$100", value: 100 },
          ],
        },
        asset_ref: null,
        fallback_motif: "compound_curve",
        pattern_interrupt: false,
        max_headline_chars: 68,
        max_subtext_chars: 140,
      },
      {
        scene_id: "ch01_sc03",
        chapter_index: 1,
        component: "HighlightedDocument",
        start_frame: 120,
        duration_frames: 60,
        headline: "Thinking, Fast and Slow",
        subtext: "Kahneman and Tversky mapped prospect theory across controlled trials.",
        data_payload: {
          excerpt: "Losses loom larger than gains across human choices under risk.",
          highlight_phrases: ["Losses loom larger"],
          source_title: "Thinking, Fast and Slow",
          book_title: "Thinking, Fast and Slow",
          author: "Daniel Kahneman",
        },
        asset_ref: null,
        fallback_motif: "book_emblem",
        pattern_interrupt: true,
        max_headline_chars: 68,
        max_subtext_chars: 140,
      },
      {
        scene_id: "ch01_sc04",
        chapter_index: 1,
        component: "SplitComparison",
        start_frame: 180,
        duration_frames: 60,
        headline: "The Coin Flip Dilemma",
        subtext: "Identical expected odds trigger opposite human reactions",
        data_payload: {
          left_title: "Gain Frame",
          right_title: "Loss Frame",
          left_points: ["+$150 upside", "Modest delight"],
          right_points: ["-$100 downside", "2x pain response"],
        },
        asset_ref: null,
        fallback_motif: "balance_scale",
        pattern_interrupt: false,
        max_headline_chars: 68,
        max_subtext_chars: 140,
      },
      {
        scene_id: "ch01_sc05",
        chapter_index: 1,
        component: "QuoteSpotlight",
        start_frame: 240,
        duration_frames: 60,
        headline: "Losses Loom Larger",
        subtext: "Prospect Theory, Econometrica 1979",
        data_payload: {
          quote_text: "Losses loom larger than equivalent gains.",
          attribution: "Kahneman & Tversky, 1979",
          emphasis_words: ["Losses", "larger"],
        },
        asset_ref: null,
        fallback_motif: "dossier_frame",
        pattern_interrupt: false,
        max_headline_chars: 68,
        max_subtext_chars: 140,
      },
    ],
  },
};

export const DEFAULT_THUMBNAIL_PROPS: TrackBThumbnailProps = {
  episodeSlug: "loss-aversion-mvp-preview",
  topic: "Why losing $100 hurts twice as much as winning $100",
  title: "2X LOSS PAIN",
  badge: "ASYMMETRIC LOSS",
  accentStat: "-200%",
  blueprint: {
    concept_name: "Asymmetric Loss Contrast",
    focal_subject: "Steep negative red curve dropping below zero reference line",
    contrast_scheme: "Obsidian slate with crimson & gold focal accents",
    overlay_text: "2X LOSS PAIN",
  },
};

export const calculateTrackBMetadata: CalculateMetadataFunction<TrackBDocumentaryProps> = ({
  props,
}) => {
  const allScenes = props.visualIr?.scenes ?? [];
  const activeScenes =
    props.chapterIndex !== null && props.chapterIndex !== undefined
      ? allScenes.filter((scene) => scene.chapter_index === props.chapterIndex)
      : allScenes;

  let totalFrames = 0;
  for (let i = 0; i < activeScenes.length; i += 1) {
    totalFrames += Math.max(0, activeScenes[i].duration_frames);
  }

  return {
    durationInFrames: Math.max(30, totalFrames),
    fps: EDITORIAL_TOKENS.fps,
    width: EDITORIAL_TOKENS.width,
    height: EDITORIAL_TOKENS.height,
  };
};

export const TrackBRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="TrackBDocumentary"
        component={TrackBComposition}
        durationInFrames={DEFAULT_TRACK_B_PROPS.visualIr.total_frames}
        fps={EDITORIAL_TOKENS.fps}
        width={EDITORIAL_TOKENS.width}
        height={EDITORIAL_TOKENS.height}
        calculateMetadata={calculateTrackBMetadata}
        defaultProps={DEFAULT_TRACK_B_PROPS}
      />
      <Still
        id="TrackBThumbnail"
        component={ThumbnailComposition}
        width={1280}
        height={720}
        defaultProps={DEFAULT_THUMBNAIL_PROPS}
      />
    </>
  );
};
