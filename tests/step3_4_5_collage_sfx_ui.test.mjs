import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as esbuild from "esbuild";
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
    load(url, context, nextLoad) {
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
      return nextLoad(url, context);
    },
  });
}

function renderWithRemotionContext(
  element,
  { width = 1920, height = 1080, fps = 30, durationInFrames = 300, frame = 30 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "RemotionContextProvider required for SSR test");

  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "collage-s345-test",
      width,
      height,
      fps,
      durationInFrames,
      defaultProps: {},
      props: {},
      defaultCodec: null,
      defaultOutName: null,
      defaultVideoImageFormat: null,
      defaultPixelFormat: null,
      defaultProResProfile: null,
      defaultSampleRate: null,
    },
    timelineContext: {
      frame: { "collage-s345-test": frame },
      isPlaying: () => false,
      isInsideFreeze: false,
      audioAndVideoTags: { current: [] },
    },
    setTimelineContext: {
      seek: null,
      setFrameWithoutSeek: () => {},
      setPlaying: () => {},
      setBuffering: () => {},
      subscribePlaying: () => () => {},
      subscribeBuffering: () => () => {},
      isPlaying: () => false,
      isBuffering: () => false,
      frameRef: { current: { "collage-s345-test": frame } },
      audioAndVideoTags: { current: [] },
    },
    sequenceContext: null,
    defaultPremountInSeconds: undefined,
    timelineTrackContext: null,
    canUseRemotionHooksContext: true,
    preloadContext: { preloadedUrls: [] },
    resolveCompositionContext: null,
    renderAssetManagerContext: { renderAssets: [] },
    sequenceManagerActionsContext: {
      registerSequence: () => {},
      unregisterSequence: () => {},
      updateSequence: () => {},
    },
    sequenceManagerRefContext: { current: null },
    sequenceRegistryContext: null,
    sequenceRegistryScopeContext: null,
    sequenceRegistrationContext: null,
    disableSequenceRegistrationContext: true,
    remotionEnvironmentContext: {
      isStudio: false,
      isRendering: false,
      isPlayer: false,
      isReadOnlyStudio: false,
    },
    visualModePropStatusesRefContext: { current: {} },
    bufferManagerContext: { current: {} },
    logLevelContext: { logLevel: "info", mountTime: 0 },
    effectPreviewContext: {
      getSnapshot: () => null,
      subscribe: () => () => {},
    },
  };

  return renderToStaticMarkup(React.createElement(Provider, { contexts }, element));
}

ensureTsxHooks();

test("Step 4: All 7 bundled studio SFX WAV files exist in public/sfx/ and are valid RIFF/WAVE", () => {
  const required = [
    "whoosh.wav",
    "stamp_slam.wav",
    "sub_impact.wav",
    "paper_rustle.wav",
    "highlighter.wav",
    "riser.wav",
    "ping.wav",
  ];
  for (const name of required) {
    const fp = path.join(REPO_ROOT, "public", "sfx", name);
    assert.ok(fs.existsSync(fp), `Missing bundled SFX WAV: public/sfx/${name}`);
    const stat = fs.statSync(fp);
    assert.ok(stat.size > 4096, `SFX WAV unexpectedly tiny: ${name} (${stat.size}B)`);
    const hdr = fs.readFileSync(fp).subarray(0, 12);
    assert.equal(hdr.subarray(0, 4).toString("ascii"), "RIFF", `${name} missing RIFF header`);
    assert.equal(hdr.subarray(8, 12).toString("ascii"), "WAVE", `${name} missing WAVE header`);
    // Verify PCM chunk sample rate > 0
    const sampleRate = fs.readFileSync(fp).readUInt32LE(24);
    assert.ok(sampleRate >= 22050, `${name} invalid sample rate ${sampleRate}`);
  }
});

test("Step 3: Dark Paper-Collage palette, chrome, camera choreography, and all 5 specialized stages render cleanly", async () => {
  const engine = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href
  );

  // Verify locked Dark Paper-Collage palette hexes
  assert.equal(engine.COLLAGE_PALETTE.canvasBase, "#0E1014");
  assert.equal(engine.COLLAGE_PALETTE.canvasSurface, "#14171D");
  assert.equal(engine.COLLAGE_PALETTE.gold, "#D4AF37");
  assert.equal(engine.COLLAGE_PALETTE.crimson, "#C62828");
  assert.equal(engine.COLLAGE_PALETTE.textPrimary, "#F2EFE9");

  // Verify ZERO live CSS blur() anywhere inside src/shared/collage/collage-engine/
  const engineDir = path.join(REPO_ROOT, "src", "shared", "collage", "collage-engine");
  const walk = (d) => {
    const out = [];
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) out.push(...walk(f));
      else if (/\.(ts|tsx)$/.test(e.name)) out.push(f);
    }
    return out;
  };
  for (const fp of walk(engineDir)) {
    const code = fs.readFileSync(fp, "utf8");
    assert.equal(
      /filter\s*:\s*["'`][^"'`]*blur\(/i.test(code),
      false,
      `Forbidden live CSS filter: blur() found in ${fp}`,
    );
  }

  // Test Chrome + all 5 specialized stages in BOTH 16:9 and 9:16
  const sampleWords = [
    { word: "هذا", sceneId: "S1", startMs: 0, endMs: 400, startFrame: 0, endFrame: 12 },
    { word: "فخ", sceneId: "S1", startMs: 500, endMs: 900, startFrame: 15, endFrame: 27 },
    { word: "نفسي", sceneId: "S1", startMs: 1000, endMs: 1500, startFrame: 30, endFrame: 45 },
  ];

  const stages = [
    {
      name: "PaperCollageChrome",
      el: React.createElement(engine.PaperCollageChrome, {
        episodeTitle: "وهم السيطرة في القرارات اليومية",
        stationLabel: "المحطة 1: الفخ",
        accent: "crimson",
        stationChangeFrame: 0,
      }),
    },
    {
      name: "CutoutPropStage",
      el: React.createElement(engine.CutoutPropStage, {
        cutoutUrl: "https://example.com/cutout.png",
        bgBlurUrl: "https://example.com/bg_blur.jpg",
        accent: "gold",
        propLabel: "ساعة جيب أرشيفية",
        durationFrames: 120,
      }),
    },
    {
      name: "BrollCollageStage",
      el: React.createElement(engine.BrollCollageStage, {
        fallbackMediaUrl: "https://example.com/broll-poster.jpg",
        bgBlurUrl: "https://example.com/bg_blur.jpg",
        accent: "crimson",
        plateLabel: "طريق مظلم ليلاً",
        durationFrames: 120,
      }),
    },
    {
      name: "ArchivalDocStage",
      el: React.createElement(engine.ArchivalDocStage, {
        docTitle: "أرشيف القضية",
        excerpt: "هذا فخ نفسي يقع فيه معظم الأذكياء كل يوم",
        highlightWords: ["فخ", "نفسي"],
        sceneWords: sampleWords,
        sceneStartFrame: 0,
        accent: "gold",
        bgBlurUrl: "https://example.com/bg_blur.jpg",
        durationFrames: 120,
      }),
    },
    {
      name: "InvestigationBoardStage",
      el: React.createElement(engine.InvestigationBoardStage, {
        cards: [
          { id: "c1", label: "بداية الصفقة", subtitle: "أمستردام 1634" },
          { id: "c2", label: "المزاد الصامت", subtitle: "هارلم 1637" },
        ],
        accent: "crimson",
        showMapPlate: true,
        mapLabel: "هارلم — هولندا",
        durationFrames: 120,
      }),
    },
    {
      name: "WordSyncedDataHUD",
      el: React.createElement(engine.WordSyncedDataHUD, {
        statData: { from: 0, to: 84, suffix: "%", unitLabel: "قرارات تلقائية" },
        accent: "gold",
        bgBlurUrl: "https://example.com/bg_blur.jpg",
        durationFrames: 120,
      }),
    },
    {
      name: "StampOverlay",
      el: React.createElement(engine.StampOverlay, {
        stampText: "فخ",
        accent: "crimson",
        sceneWords: sampleWords,
        sceneStartFrame: 0,
      }),
    },
    {
      name: "KineticArabicCallout",
      el: React.createElement(engine.KineticArabicCallout, {
        displayText: "هذا فخ نفسي خطير",
        sceneWords: sampleWords,
        sceneStartFrame: 0,
        sceneDurationFrames: 120,
        highlightWords: ["فخ"],
        accent: "crimson",
      }),
    },
  ];

  for (const vp of [
    { label: "16:9", width: 1920, height: 1080 },
    { label: "9:16", width: 1080, height: 1920 },
  ]) {
    for (const s of stages) {
      const html = renderWithRemotionContext(s.el, {
        width: vp.width,
        height: vp.height,
        fps: 30,
        durationInFrames: 120,
        frame: 40,
      });
      assert.ok(html.includes(`data-component="${s.name}"`), `${s.name}@${vp.label} missing marker`);
      assert.equal(html.includes("NaN"), false, `${s.name}@${vp.label} contains NaN`);
      assert.equal(/blur\(\d+/i.test(html), false, `${s.name}@${vp.label} rendered live blur()`);
    }
  }

  // Confirm BrollCollageStage renders muted <OffthreadVideo> for videoUrl in Remotion runtime
  const brollSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"),
    "utf8",
  );
  assert.ok(brollSrc.includes("<OffthreadVideo") && brollSrc.includes("muted"));

  // Test Step 2 storyboard field wiring into buildCollageBeatTimeline (3.5s-4.5s pacing)
  const timeline = engine.buildCollageBeatTimeline(
    [
      {
        id: "Scene01",
        displayText: "هذا فخ نفسي متكرر",
        spokenText: "هذا فخ نفسي متكرر",
        emotion: "hook",
        visual_mode: "cutout_prop",
        cutout_url: "https://example.com/prop.png",
        bg_blur_url: "https://example.com/blur.jpg",
        stamp_text: "فخ",
        highlight_words: ["فخ"],
        station_label: "المحطة 1: الفخ",
        collage_accent: "crimson",
      },
      {
        id: "Scene02",
        displayText: "وهذا فيديو حقيقي يوضح التشتت",
        spokenText: "وهذا فيديو حقيقي يوضح التشتت",
        emotion: "tension",
        visual_mode: "broll_video",
        video_url: "https://example.com/clip.mp4",
        bg_blur_url: "https://example.com/blur2.jpg",
        collage_accent: "gold",
      },
    ],
    {
      scenes: [
        { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 4 },
        { sceneId: "Scene02", startFrame: 120, endFrame: 390, durationFrames: 270, startMs: 4000, endMs: 13000, wordCount: 5 },
      ],
    },
    30,
    390,
  );
  assert.ok(timeline.length >= 3, "Long 9s scene should subdivide cleanly into 3.5s-4.5s collage beats");
  assert.equal(timeline[0].stageKind, "cutout_prop");
  assert.equal(timeline[0].stampText, "فخ");
  assert.equal(timeline[0].stationLabel, "المحطة 1: الفخ");
  assert.equal(timeline[1].stageKind, "broll_video");

  // Clean esbuild compile check for the collage engine
  const bundle = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    external: ["react", "react-dom", "react/*", "remotion", "@remotion/*"],
  });
  assert.equal(bundle.errors.length, 0);
});

test("Step 4: Dead Silence dip before stamped reveals & unified Cinema LUT filter builder", async () => {
  const { computeDeadSilenceWindows, computeUnderscoreVolumeAtFrame, collectMotionBeatFoleyCues } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx")).href
  );
  const { buildVideoFilterChain, ATHAR_CINEMA_LUT_FILTER } = await import(
    pathToFileURL(path.join(REPO_ROOT, "scripts/apply-cinema-lut.mjs")).href
  );

  const fps = 30;
  const scenes = [
    { id: "S1", displayText: "افتتاحية", emotion: "hook" },
    { id: "S2", displayText: "هنا يقع الفخ", emotion: "revelation", stamp_text: "فخ", cutout_url: "a.png", isChapterStart: true, station_label: "المحطة 2: الدليل" },
  ];
  const timings = {
    scenes: [
      { sceneId: "S1", startFrame: 0, endFrame: 150, durationFrames: 150, startMs: 0, endMs: 5000, wordCount: 1 },
      { sceneId: "S2", startFrame: 150, endFrame: 300, durationFrames: 150, startMs: 5000, endMs: 10000, wordCount: 3 },
    ],
  };

  const windows = computeDeadSilenceWindows({ scenes, timings, fps });
  assert.equal(windows.length, 1);
  assert.ok(windows[0].endFrame - windows[0].startFrame >= 30 && windows[0].endFrame - windows[0].startFrame <= 45);
  assert.equal(
    computeUnderscoreVolumeAtFrame({
      frame: windows[0].startFrame + 5,
      fps,
      durationInFrames: 300,
      dropFrame: 0,
      speakingFactor: 0,
      isVertical: false,
      isSeamlessLoop: false,
      outroFadeFrames: 15,
      deadSilenceWindows: windows,
    }),
    0,
    "Music volume must dip to exact 0 during Dead Silence window",
  );

  const cues = collectMotionBeatFoleyCues({ scenes, timings, fps });
  assert.ok(cues.some((c) => c.cue === "paper_rustle"));
  assert.ok(cues.some((c) => c.cue === "stamp_slam"));
  assert.ok(cues.some((c) => c.cue === "sub_impact"));
  assert.ok(cues.some((c) => c.cue === "riser"));
  assert.ok(cues.some((c) => c.cue === "ping"));

  const fullChain = buildVideoFilterChain({ scaleFilter: "scale=2560:1440:flags=lanczos", enableLut: true, tier: "full" });
  assert.ok(fullChain.includes("scale=2560:1440:flags=lanczos"));
  assert.ok(fullChain.includes(ATHAR_CINEMA_LUT_FILTER));
  const minimalChain = buildVideoFilterChain({ enableLut: false });
  assert.equal(minimalChain, "noise=alls=2:allf=t");
});

test("Step 5: fast_test_45s end-to-end wiring + save_scene_override + workflow YAML & 4 media secrets", async () => {
  const { handleFactoryGateRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/factory-gate.js")).href
  );

  const dispatchedInputs = [];
  let patchedBody = null;
  const fakeFetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u.includes("/actions/workflows/render-video.yml/dispatches")) {
      dispatchedInputs.push(body?.inputs);
      return new Response(null, { status: 204 });
    }
    if (u.includes("/rest/v1/episodes?select=")) {
      return new Response(
        JSON.stringify([
          {
            id: "55555555-5555-5555-5555-555555555555",
            platform: "youtube",
            script_json: {
              blueprint_id: "athar_youtube_ar",
              fast_test_45s: true,
              scenes: [{ id: "Scene01", displayText: "تجربة", literal_prop_prompt: "old prompt" }],
              storyboard: [{ scene_index: 0, scene_id: "Scene01", literal_prop_prompt: "old prompt" }],
            },
          },
        ]),
        { status: 200 },
      );
    }
    if (u.includes("/rest/v1/episodes") && init.method === "POST") {
      return new Response(JSON.stringify([{ id: "66666666-6666-6666-6666-666666666666", slug: "fast-45s-test" }]), { status: 201 });
    }
    if (u.includes("/rest/v1/episodes") && init.method === "PATCH") {
      patchedBody = body;
      return new Response(JSON.stringify([{}]), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", GITHUB_TOKEN: "ghp_tok" };

  // 1) dispatch_draft forwards fast_test_45s: "true"
  const dRes = await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({
        action: "dispatch_draft",
        blueprint: "athar_youtube_ar",
        topic: "اختبار سريع",
        fast_test_45s: true,
      }),
    }),
    env,
    fakeFetch,
  );
  const dJson = await dRes.json();
  assert.equal(dRes.status, 200);
  assert.equal(dJson.fast_test_45s, true);
  assert.equal(dispatchedInputs[0]?.fast_test_45s, "true");

  // 2) save_scene_override persists swapped prompt & custom video clip
  const oRes = await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({
        action: "save_scene_override",
        episode_id: "55555555-5555-5555-5555-555555555555",
        override: {
          scene_index: 0,
          scene_id: "Scene01",
          literal_prop_prompt: "brass compass on slate",
          custom_override_url: "https://cdn.example.com/hook.mp4",
          custom_override_type: "video",
          regenerate_requested: true,
        },
      }),
    }),
    env,
    fakeFetch,
  );
  assert.equal(oRes.status, 200);
  assert.equal(patchedBody?.script_json?.scenes?.[0]?.literal_prop_prompt, "brass compass on slate");
  assert.equal(patchedBody?.script_json?.scenes?.[0]?.video_url, "https://cdn.example.com/hook.mp4");

  // 3) Check UI components expose Arabic fast test toggle and storyboard gate labels
  const promptBarSrc = fs.readFileSync(path.join(REPO_ROOT, "web/src/components/ui/PromptBar.tsx"), "utf8");
  const createFormSrc = fs.readFileSync(path.join(REPO_ROOT, "web/src/components/CreateEpisodeForm.tsx"), "utf8");
  const sbGridSrc = fs.readFileSync(path.join(REPO_ROOT, "web/src/components/StoryboardReviewGrid.tsx"), "utf8");
  const directorSrc = fs.readFileSync(path.join(REPO_ROOT, "scripts/cloud_director.py"), "utf8");
  assert.ok(promptBarSrc.includes("اختبار سريع (45 ثانية)"));
  assert.ok(createFormSrc.includes("اختبار سريع (45 ثانية)"));
  assert.ok(sbGridSrc.includes("تبديل اللقطة"));
  assert.ok(sbGridSrc.includes("رفع لقطة مخصصة"));
  assert.ok(directorSrc.includes("--fast-test-45s"));

  // 4) Validate render-video.yml preserves ALL 4 media secrets + fast_test_45s + Cinema LUT step
  const wfText = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/render-video.yml"), "utf8");
  assert.match(wfText, /fast_test_45s:/);
  assert.match(wfText, /FAST_TEST_45S:\s*\$\{\{\s*inputs\.fast_test_45s/);
  assert.match(wfText, /apply-cinema-lut\.mjs/);
  for (const secret of [
    "PIXABAY_API_KEY",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "UNSPLASH_ACCESS_KEY",
  ]) {
    assert.ok(wfText.includes(`secrets.${secret}`), `Missing secret ${secret} in render-video.yml`);
  }
});
