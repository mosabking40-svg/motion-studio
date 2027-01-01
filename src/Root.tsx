import { Composition, Still } from "remotion";
import { BRAND_CONFIG, resolvePlatformFps } from "./config/brand";
import { MyComposition } from "./Composition";
import { MotionShowcaseFixture } from "./motion/MotionShowcaseFixture";
import { ThumbnailComposition } from "./visual_engine/ThumbnailComposition";
import {
  CoverPoster,
  ThumbnailA,
  ThumbnailB,
  ThumbnailC,
  UniversalVideo,
  calculateCoverMetadata,
  calculateThumbnailMetadata,
  calculateUniversalMetadata,
  computeTrackADurationWithVisualTail,
  computeTrackATailHoldFrames,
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

const scaleTimingsInitialFrames = (timings: VideoTimings, platform = "tiktok"): number => {
  const targetFps = resolvePlatformFps(platform);
  const srcFps = Math.max(1, timings.fps || targetFps);
  const tailHold = computeTrackATailHoldFrames(targetFps);
  const audioFrames =
    typeof timings.audioDurationMs === "number" && timings.audioDurationMs > 0
      ? Math.ceil((timings.audioDurationMs / 1000) * targetFps)
      : 0;
  // Hard audio-video duration lock: never allow stale totalFrames to extend past actual audio duration
  if (audioFrames > 0) {
    return computeTrackADurationWithVisualTail(audioFrames, tailHold);
  }
  const baseFrames = Math.max(1, Math.ceil((timings.totalFrames / srcFps) * targetFps));
  return computeTrackADurationWithVisualTail(baseFrames, tailHold);
};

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
        durationInFrames={scaleTimingsInitialFrames(compoundHabitsTimings as VideoTimings)}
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
        durationInFrames={scaleTimingsInitialFrames(bookTest10sTimings as VideoTimings)}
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
        durationInFrames={scaleTimingsInitialFrames(midnightMotivationTimings as VideoTimings)}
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
        durationInFrames={scaleTimingsInitialFrames(benFranklinTimings as VideoTimings)}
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
        durationInFrames={scaleTimingsInitialFrames(benFranklinTimings as VideoTimings)}
        fps={BRAND_CONFIG.canvas.fps}
        width={BRAND_CONFIG.canvas.width}
        height={BRAND_CONFIG.canvas.height}
        calculateMetadata={calculateUniversalMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "tiktok",
          fps: BRAND_CONFIG.canvas.fps,
          targetDurationSec: 30,
          audio_only_export: false,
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
      <Still
        id="ThumbnailC"
        component={ThumbnailC}
        width={1280}
        height={720}
        calculateMetadata={calculateThumbnailMetadata}
        defaultProps={{
          slug: "ben-franklin-effect",
          platform: "youtube",
          variant: "C",
          coverHeadline: benFranklinScript.title,
          script: benFranklinScript as VideoScriptSpec,
        }}
      />
      <Still
        id="TrackAVerticalCover"
        component={ThumbnailComposition}
        width={1080}
        height={1920}
        defaultProps={{
          viewportMode: "9:16",
          direction: "rtl",
          episodeSlug: "ben-franklin-effect",
          title: "لا تساعده، اطلب منه!",
          badge: "ملف أثر • سرّ نفسي",
          accentStat: "2X",
          stampLabel: "مكشوف",
          topic: benFranklinScript.title,
        }}
      />
      <Composition
        id="AtharMotionShowcase16x9"
        component={MotionShowcaseFixture}
        durationInFrames={11 * 3 * 60}
        fps={60}
        width={1920}
        height={1080}
        defaultProps={{
          subtitleText: "في عام 1634 بيعت بصلة توليب مقابل منزل كامل — الملف #26",
        }}
      />
      <Composition
        id="AtharMotionShowcase9x16"
        component={MotionShowcaseFixture}
        durationInFrames={11 * 3 * 30}
        fps={30}
        width={1080}
        height={1920}
        defaultProps={{
          subtitleText: "في عام 1634 بيعت بصلة توليب مقابل منزل كامل — الملف #26",
        }}
      />
    </>
  );
};
