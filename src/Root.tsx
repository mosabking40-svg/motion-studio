import { Composition, Still } from "remotion";
import { BRAND_CONFIG } from "./config/brand";
import { MyComposition } from "./Composition";
import {
  CoverPoster,
  UniversalVideo,
  calculateUniversalMetadata,
  type VideoScriptSpec,
  type VideoTimings,
} from "./shared/collage";
import { PlatoGreeceComposition } from "./videos/plato-greece/MainComposition";
import { MainComposition as StoicControlComposition } from "./videos/stoic-control/MainComposition";
import stoicScript from "./videos/stoic-control/script.json";
import compoundHabitsScript from "./videos/compound-habits/script.json";
import compoundHabitsTimings from "./videos/compound-habits/timings.json";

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
    </>
  );
};
