import { Composition, Still } from "remotion";
import { BRAND_CONFIG } from "./config/brand";
import { MyComposition } from "./Composition";
import {
  CoverPoster,
  ThumbnailA,
  ThumbnailB,
  UniversalVideo,
  calculateCoverMetadata,
  calculateThumbnailMetadata,
  calculateUniversalMetadata,
  type VideoScriptSpec,
  type VideoTimings,
} from "./shared/collage";
import { PlatoGreeceComposition } from "./videos/plato-greece/MainComposition";
import { MainComposition as StoicControlComposition } from "./videos/stoic-control/MainComposition";
import stoicScript from "./videos/stoic-control/script.json";
import compoundHabitsScript from "./videos/compound-habits/script.json";
import compoundHabitsTimings from "./videos/compound-habits/timings.json";
import bookTest10sScript from "./videos/book-test-10s/script.json";
import bookTest10sTimings from "./videos/book-test-10s/timings.json";
import midnightMotivationScript from "./videos/midnight-motivation/script.json";
import midnightMotivationTimings from "./videos/midnight-motivation/timings.json";
import benFranklinScript from "./videos/ben-franklin-effect/script.json";
import benFranklinTimings from "./videos/ben-franklin-effect/timings.json";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <MyComposition />
      <PlatoGreeceComposition />
      <Composition
        id="stoic-control"
        component={StoicControlComposition}
        durationInFrames={stoicScript.durationInFrames}
        fps={stoicScript.fps}
        width={stoicScript.width}
        height={stoicScript.height}
      />
      <Composition
        id="compound-habits"
        component={UniversalVideo}
        durationInFrames={compoundHabitsTimings.totalFrames}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "compound-habits",
          script: compoundHabitsScript as VideoScriptSpec,
          timings: compoundHabitsTimings as VideoTimings,
        }}
      />
      <Still
        id="compound-habits-cover"
        component={CoverPoster}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        defaultProps={{
          slug: "compound-habits",
          script: compoundHabitsScript as VideoScriptSpec,
        }}
      />
      <Composition
        id="book-test-10s"
        component={UniversalVideo}
        durationInFrames={bookTest10sTimings.totalFrames}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "book-test-10s",
          script: bookTest10sScript as VideoScriptSpec,
          timings: bookTest10sTimings as VideoTimings,
        }}
      />
      <Still
        id="book-test-10s-cover"
        component={CoverPoster}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        defaultProps={{
          slug: "book-test-10s",
          script: bookTest10sScript as VideoScriptSpec,
        }}
      />
      <Composition
        id="midnight-motivation"
        component={UniversalVideo}
        durationInFrames={midnightMotivationTimings.totalFrames}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "midnight-motivation",
          script: midnightMotivationScript as VideoScriptSpec,
          timings: midnightMotivationTimings as VideoTimings,
        }}
      />
      <Still
        id="midnight-motivation-cover"
        component={CoverPoster}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        defaultProps={{
          slug: "midnight-motivation",
          script: midnightMotivationScript as VideoScriptSpec,
        }}
      />
      <Composition
        id="ben-franklin-effect"
        component={UniversalVideo}
        durationInFrames={benFranklinTimings.totalFrames}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          script: benFranklinScript as VideoScriptSpec,
          timings: benFranklinTimings as VideoTimings,
        }}
      />
      <Still
        id="ben-franklin-effect-cover"
        component={CoverPoster}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        defaultProps={{
          slug: "ben-franklin-effect",
          script: benFranklinScript as VideoScriptSpec,
        }}
      />
      <Composition
        id="AtharFactoryVideo"
        component={UniversalVideo}
        durationInFrames={benFranklinTimings.totalFrames}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "tiktok",
          targetDurationSec: 30,
          script: benFranklinScript as VideoScriptSpec,
          timings: benFranklinTimings as VideoTimings,
        }}
      />
      <Still
        id="AtharCover"
        component={CoverPoster}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateCoverMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "tiktok",
          coverHeadline: benFranklinScript.title,
          script: benFranklinScript as VideoScriptSpec,
        }}
      />
      <Still
        id="ThumbnailA"
        component={ThumbnailA}
        width={1280}
        height={720}
        calculateMetadata={calculateThumbnailMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "youtube",
          variant: "A",
          coverHeadline: benFranklinScript.title,
          script: benFranklinScript as VideoScriptSpec,
        }}
      />
      <Still
        id="ThumbnailB"
        component={ThumbnailB}
        width={1280}
        height={720}
        calculateMetadata={calculateThumbnailMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "youtube",
          variant: "B",
          coverHeadline: benFranklinScript.title,
          script: benFranklinScript as VideoScriptSpec,
        }}
      />
    </>
  );
};
