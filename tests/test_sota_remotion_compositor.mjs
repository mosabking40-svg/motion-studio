import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as remotion from "remotion";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

let hooksRegistered = false;
function ensureTsxHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;

  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL &&
        context.parentURL.startsWith("file:")
      ) {
        const basePath = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
        if (/\.(css|scss|sass|less|png|jpg|jpeg|webp|svg|woff2?)$/i.test(basePath)) {
          return {
            shortCircuit: true,
            url: `data:text/javascript,export default ${JSON.stringify(specifier)};`,
          };
        }
        for (const c of [
          basePath,
          `${basePath}.tsx`,
          `${basePath}.ts`,
          `${basePath}.jsx`,
          `${basePath}.js`,
          path.join(basePath, "index.tsx"),
          path.join(basePath, "index.ts"),
        ]) {
          if (fs.existsSync(c) && fs.statSync(c).isFile()) {
            return { shortCircuit: true, url: pathToFileURL(c).href };
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, _context, nextLoad) {
      if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
        const src = fs.readFileSync(fileURLToPath(url), "utf8");
        const out = ts.transpileModule(src, {
          fileName: fileURLToPath(url),
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
        });
        return { shortCircuit: true, format: "module", source: out.outputText };
      }
      return nextLoad(url, _context);
    },
  });
}

function renderWithRemotionContext(
  element,
  { width = 1080, height = 1920, fps = 30, durationInFrames = 900, frame = 0 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "RemotionContextProvider required");
  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: { compositions: [], canvasContent: null, currentCompositionMetadata: null, currentAssetMetadata: null },
    videoContext: {
      id: "sota-comp-test", width, height, fps, durationInFrames,
      defaultProps: {}, props: {}, defaultCodec: null, defaultOutName: null,
      defaultVideoImageFormat: null, defaultPixelFormat: null, defaultProResProfile: null, defaultSampleRate: null,
    },
    timelineContext: { frame: { "sota-comp-test": frame }, isPlaying: () => false, isInsideFreeze: false, audioAndVideoTags: { current: [] } },
    setTimelineContext: {
      seek: null, setFrameWithoutSeek: () => {}, setPlaying: () => {}, setBuffering: () => {},
      subscribePlaying: () => () => {}, subscribeBuffering: () => () => {},
      isPlaying: () => false, isBuffering: () => false,
      frameRef: { current: { "sota-comp-test": frame } }, audioAndVideoTags: { current: [] },
    },
    sequenceContext: null, defaultPremountInSeconds: undefined, timelineTrackContext: null,
    canUseRemotionHooksContext: true, preloadContext: { preloadedUrls: [] }, resolveCompositionContext: null,
    renderAssetManagerContext: { renderAssets: [] },
    sequenceManagerActionsContext: { registerSequence: () => {}, unregisterSequence: () => {}, updateSequence: () => {} },
    sequenceManagerRefContext: { current: null }, sequenceRegistryContext: null,
    sequenceRegistryScopeContext: null, sequenceRegistrationContext: null,
    disableSequenceRegistrationContext: true,
    remotionEnvironmentContext: { isStudio: false, isRendering: false, isPlayer: false, isReadOnlyStudio: false },
    visualModePropStatusesRefContext: { current: {} }, bufferManagerContext: { current: {} },
    logLevelContext: { logLevel: "info", mountTime: 0 },
    effectPreviewContext: { getSnapshot: () => null, subscribe: () => () => {} },
  };
  return renderToStaticMarkup(React.createElement(Provider, { contexts }, element));
}

ensureTsxHooks();

const loadEngine = async () =>
  import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href);

test("Module 5: Global continuous word-exact karaoke emits 100% of spoken words with intact Arabic hamzas", async () => {
  const engine = await loadEngine();
  const scenes = [
    { id: "Scene01", display_text: "إن الآخرين يراقبون أوراقك لأنهم يبحثون عن خطأ" },
    { id: "Scene02", display_text: "إلى متى ستظل تؤجل قرارك لأنك تخاف الرفض؟" },
  ];
  const timings = [
    { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120 },
    { sceneId: "Scene02", startFrame: 120, endFrame: 240, durationFrames: 120 },
  ];
  const globalWords = engine.buildGlobalWordTimeline(scenes, timings, [], 30, 240);
  const expectedWords = scenes.flatMap((s) => s.display_text.split(/\s+/));
  assert.equal(globalWords.length, expectedWords.length, "100% of spoken words must survive across beat cuts");
  assert.deepEqual(globalWords.map((w) => w.word), expectedWords);
  // Check strict monotonic frame order & intact hamzas
  for (let i = 1; i < globalWords.length; i += 1) {
    assert.ok(globalWords[i].startFrame >= globalWords[i - 1].startFrame);
  }
  const html = renderWithRemotionContext(
    React.createElement(engine.GlobalKaraokeCaptions, { globalWords, highlightWords: ["أوراقك"], accent: "gold" }),
    { frame: 40, durationInFrames: 240, fps: 30 },
  );
  assert.ok(html.includes('data-component="GlobalKaraokeCaptions"'));
  assert.ok(html.includes("إن") && html.includes("الآخرين"));
});

test("Module 5: Visual Director mode single source of truth + hand_circle <= 2 (min 10s gap) + saliency focal point", async () => {
  const engine = await loadEngine();
  const scenes = Array.from({ length: 6 }, (_, i) => ({
    id: `Scene0${i + 1}`,
    displayText: `مشهد رقم ${i + 1} يحتوي على نص كامل`,
    spokenText: `مشهد رقم ${i + 1} يحتوي على نص كامل`,
    visual_mode: i === 2 ? "editorial_scene_full" : "integrated_cutout",
    media_url: `assets/test/scene_${i + 1}.png`,
    cutout_url: i === 2 ? null : `assets/test/cutout_${i + 1}.png`,
    focal_x: 0.68,
    focal_y: 0.34,
    allow_hand_circle: true,
    emotion: i === 0 ? "hook" : "twist",
  }));
  const timings = {
    scenes: scenes.map((s, i) => ({
      sceneId: s.id,
      startFrame: i * 180,
      endFrame: (i + 1) * 180,
      durationFrames: 180,
      wordCount: 6,
    })),
  };
  const slices = engine.buildCollageBeatTimeline(scenes, timings, 30, 1080, { isVertical: true });
  const circled = slices.filter((sl) => sl.allowHandCircle === true);
  assert.ok(circled.length <= 2, `Expected hand_circle <= 2, got ${circled.length}`);
  if (circled.length === 2) {
    assert.ok(circled[1].startFrame - circled[0].startFrame >= 10 * 30, "hand_circles must be >= 10s apart");
  }
  const s3Slice = slices.find((sl) => sl.scene.id === "Scene03");
  assert.ok(s3Slice, "Scene03 slice must exist");
  assert.equal(s3Slice.isEditorialSceneFull, true);
  assert.equal(s3Slice.focalX, 0.68);
  assert.equal(s3Slice.focalY, 0.34);

  // Verify CutTransitionOverlay renders crisp zero-shift accent at whip_pan cut
  const overlaySlices = [
    { ...slices[0], transitionKind: "cut", startFrame: 0 },
    { ...slices[1], transitionKind: "whip_pan", startFrame: 180 },
  ];
  const ovHtml = renderWithRemotionContext(
    React.createElement(engine.CutTransitionOverlay, { slices: overlaySlices }),
    { frame: 180, fps: 30, durationInFrames: 360 },
  );
  assert.ok(ovHtml.includes('data-component="CutTransitionOverlay"'));
  assert.ok(ovHtml.includes('data-transition-kind="whip_pan"'));
});

test("Module 5: ArchivalDocStage live word-synced highlighter sweep across ALL highlight words", async () => {
  const engine = await loadEngine();
  const excerpt = "إن الآخرين يراقبون أوراقك لأنهم ينتظرون خطأ";
  const words = excerpt.split(" ").map((word, idx) => ({
    word,
    sceneId: "Scene01",
    startMs: idx * 300,
    endMs: (idx + 1) * 300,
    startFrame: idx * 9,
    endFrame: (idx + 1) * 9,
  }));
  const html = renderWithRemotionContext(
    React.createElement(engine.ArchivalDocStage, {
      docTitle: "القاعدة الأولى",
      excerpt,
      highlightWords: ["الآخرين", "أوراقك", "خطأ"],
      sceneWords: words,
      sceneStartFrame: 0,
      durationFrames: 90,
      accent: "gold",
    }),
    { frame: 75, fps: 30, durationInFrames: 90 },
  );
  const highlightedMatches = html.match(/data-highlighted="true"/g) || [];
  assert.equal(highlightedMatches.length, 3, "All 3 highlight words must receive live sweep spans");
});

test("Module 5: Cinema-CPU stages keep static PNG vignettes, permit controlled studio rim lighting, and ban WebGL/Three.js", () => {
  const brollSrc = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"), "utf8");
  assert.ok(brollSrc.includes('from "@remotion/media"'), "BrollCollageStage must migrate to @remotion/media <Video>");
  assert.ok(brollSrc.includes("static_vignette_overlay"), "BrollCollageStage must use pre-baked static PNG vignette");
  assert.ok(brollSrc.includes('data-layer="studio-rim-glow"'), "BrollCollageStage must render controlled Cinema-CPU warm studio rim light");
  assert.ok(!/\bwebgl2?\b|three\.js|@remotion\/three/i.test(brollSrc), "BrollCollageStage must not use WebGL/Three.js");
  assert.ok(!brollSrc.includes("filter:"), "BrollCollageStage must not apply full-frame live CSS blur filters");

  const canvasSrc = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/collage-engine/DarkPaperCanvas.tsx"), "utf8");
  assert.ok(canvasSrc.includes("static_vignette_overlay"), "DarkPaperCanvas must use pre-baked static PNG vignette");
  assert.ok(!/\bwebgl2?\b|three\.js|@remotion\/three/i.test(canvasSrc), "DarkPaperCanvas must not use WebGL/Three.js");
});
