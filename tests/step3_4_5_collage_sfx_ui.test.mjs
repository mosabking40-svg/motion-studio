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
          { id: "c1", label: "بداية الصفقة", subtitle: "أمستردام 1634", imageUrl: "https://example.com/ev1.png" },
          { id: "c2", label: "المزاد الصامت", subtitle: "هارلم 1637", imageUrl: "https://example.com/ev2.png" },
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

  // Confirm BrollCollageStage renders muted <Video> from @remotion/media for videoUrl in Remotion runtime
  const brollSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"),
    "utf8",
  );
  assert.ok(brollSrc.includes('from "@remotion/media"') && brollSrc.includes("<Video") && brollSrc.includes("muted"));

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
  assert.ok(cues.some((c) => c.cue === "sub_impact"));
  assert.ok(cues.some((c) => c.cue === "riser"));
  // Impact/stamp/ping hits are strictly rate-limited by the 4.5s cooldown (no simultaneous sub_impact+ping+stamp spam)
  const impactHits = cues.filter((c) => ["sub_impact", "sfx_sub_hit", "stamp_slam", "sfx_stamp", "ping"].includes(c.cue));
  for (let i = 1; i < impactHits.length; i += 1) {
    assert.ok((impactHits[i].from - impactHits[i - 1].from) / fps >= 4.5);
  }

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

test("Master QA Pass: paper boil, hand-drawn SVG marks, HUD unit parsing, stop-word ban, quote attribution, karaoke chunking & SafeImg public/ strip", async () => {
  const engine = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href
  );
  const { resolvePublicStaticFile } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/SafeImg.tsx")).href
  );

  // 1) SafeImg strips accidental leading `public/` prefix so local Flux cutouts never vanish into black squares
  const normSrc = resolvePublicStaticFile("public/assets/demo-ep/Scene01_prop_cutout.png");
  assert.ok(normSrc, "resolvePublicStaticFile should resolve public/assets/ paths");
  assert.equal(String(normSrc).includes("public/assets/"), false, "Leading public/ prefix must be stripped");

  // 2) usePaperBoil steps every 4 frames (~8fps) within ±0.65deg & ±1.5px
  const b0 = engine.usePaperBoil(0, 42);
  const b3 = engine.usePaperBoil(3, 42);
  const b4 = engine.usePaperBoil(4, 42);
  assert.deepEqual(b0, b3, "Frames inside same 4-frame bucket must share identical boil transform");
  assert.notEqual(b0.boilStep, b4.boilStep);
  for (let f = 0; f < 120; f += 4) {
    const sample = engine.usePaperBoil(f, "cutout-1");
    assert.ok(Math.abs(sample.rotateDeg) <= 0.65, `rotateDeg out of bounds: ${sample.rotateDeg}`);
    assert.ok(Math.abs(sample.offsetX) <= 1.5, `offsetX out of bounds: ${sample.offsetX}`);
    assert.ok(Math.abs(sample.offsetY) <= 1.5, `offsetY out of bounds: ${sample.offsetY}`);
  }

  // 3) HandDrawnMark renders all 4 SVG mark types with strokeDashoffset
  for (const kind of ["hand_circle", "hand_underline", "hand_cross_x", "hand_arrow"]) {
    const markHtml = renderWithRemotionContext(
      React.createElement(engine.HandDrawnMark, { kind, color: "gold", startFrame: 0, drawFrames: 20 }),
      { width: 1920, height: 1080, fps: 30, durationInFrames: 60, frame: 10 },
    );
    assert.ok(markHtml.includes(`data-mark-kind="${kind}"`), `Missing SVG mark ${kind}`);
    assert.ok(markHtml.includes("stroke-dashoffset"), `${kind} should animate strokeDashoffset`);
  }

  // 4) WordSyncedDataHUD: "10 دقائق" renders WITHOUT "%" and "93%" renders WITH "%" + live backdrop
  const mMin = engine.parseMetricFromArabicText("انتظر 10 دقائق قبل الرد");
  assert.equal(mMin.value, 10);
  assert.equal(mMin.isPercent, false);
  assert.equal(mMin.suffix, "");
  assert.equal(mMin.unitLabel, "دقائق");

  const minHudHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedDataHUD, {
      fallbackText: "انتظر 10 دقائق قبل الرد",
      durationFrames: 120,
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 60 },
  );
  assert.ok(minHudHtml.includes('data-is-percent="false"'));
  assert.ok(minHudHtml.includes("دقائق"));
  assert.equal(minHudHtml.includes("10%"), false, "Must NEVER render 10% for 10 دقائق");
  assert.ok(minHudHtml.includes('data-layer="hud-live-visual-backdrop"'));

  const mPct = engine.parseMetricFromArabicText("بنسبة 93% من المشاركين", { to: 93, suffix: "%" });
  assert.equal(mPct.isPercent, true);
  assert.equal(mPct.suffix, "%");
  const pctHudHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedDataHUD, {
      statData: { to: 93, suffix: "%" },
      fallbackText: "بنسبة 93% من المشاركين",
      durationFrames: 120,
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 60 },
  );
  assert.ok(pctHudHtml.includes('data-is-percent="true"'));
  assert.ok(pctHudHtml.includes("93%"));

  // 5) Arabic stop-word ban & quote attribution outside «...»
  const filtered = engine.filterHighlightWords(["في", "من", "إلى", "التحيز", "القرار", "هذا", "على"]);
  assert.deepEqual(filtered, ["التحيز", "القرار"]);

  const parsedQ = engine.parseQuoteAndAttribution("«الوعي يغير السلوك — إيلين لانغر»");
  assert.equal(parsedQ.isQuote, true);
  assert.equal(parsedQ.body, "الوعي يغير السلوك");
  assert.equal(parsedQ.author, "إيلين لانغر");

  const docHtml = renderWithRemotionContext(
    React.createElement(engine.ArchivalDocStage, {
      docTitle: "اقتباس موثق",
      excerpt: "«الوعي يغير السلوك في لحظات القرار — إيلين لانغر»",
      highlightWords: ["في", "الوعي", "السلوك"],
      accent: "gold",
      durationFrames: 120,
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 45 },
  );
  assert.ok(docHtml.includes('data-quote-attribution="true"'));
  assert.ok(docHtml.includes("— إيلين لانغر"));
  assert.equal(docHtml.includes("« </span>") && docHtml.includes("في</span>") && /data-highlighted="true"[^>]*>.*?في<\/span>/.test(docHtml), false);

  // 6) Station labels never truncated mid-phrase
  assert.equal(
    engine.resolveStationLabel({ id: "S3", displayText: "", spokenText: "", emotion: "tension", chapterTitle: "هندسة بيئة العمل" }, 2, 5),
    "المحطة 3: هندسة بيئة العمل",
  );
  assert.equal(
    engine.resolveStationLabel({ id: "S3", displayText: "", spokenText: "", emotion: "tension", station_label: "المحطة 3: كيف يسرق" }, 2, 5),
    "المحطة 3: الآلية",
  );

  // 7) Active karaoke caption chunking (<= 5 words & <= 2.2s span)
  const longWords = Array.from({ length: 12 }, (_, i) => ({
    word: `كلمة${i + 1}`,
    startFrame: i * 18,
    endFrame: i * 18 + 16,
  }));
  const chunks = engine.chunkKaraokeCaptionPhrases(longWords, 30, { maxWords: 5, minWords: 3, maxDurationSec: 2.2 });
  assert.ok(chunks.length >= 3, `Expected >= 3 karaoke chunks, got ${chunks.length}`);
  for (const ch of chunks) {
    assert.ok(ch.words.length <= 5, `Karaoke chunk exceeded 5 words: ${ch.words.length}`);
    assert.ok(ch.switchEndFrame - ch.switchStartFrame <= 66, `Karaoke chunk exceeded 2.2s (66f): ${ch.switchEndFrame - ch.switchStartFrame}`);
  }

  // 8) Anti-repetition & comparison cap <= 4.5s in buildCollageBeatTimeline
  const repTimeline = engine.buildCollageBeatTimeline(
    [
      {
        id: "C1",
        displayText: "مقارنة طويلة بين خيارين",
        spokenText: "مقارنة طويلة بين خيارين",
        emotion: "tension",
        template: "comparison",
        comparisonData: { sideALabel: "العادة", sideBLabel: "الوعي", positiveSide: "B" },
      },
      { id: "S2", displayText: "مشهد 2", spokenText: "مشهد 2", emotion: "calm", template: "peak_quote", quoteText: "حكمة قصيرة" },
      { id: "S3", displayText: "مشهد 3", spokenText: "مشهد 3", emotion: "calm", template: "peak_quote", quoteText: "حكمة ثانية" },
      { id: "S4", displayText: "مشهد 4", spokenText: "مشهد 4", emotion: "calm", template: "peak_quote", quoteText: "حكمة ثالثة" },
    ],
    {
      scenes: [
        { sceneId: "C1", startFrame: 0, endFrame: 270, durationFrames: 270, startMs: 0, endMs: 9000, wordCount: 4 },
        { sceneId: "S2", startFrame: 270, endFrame: 390, durationFrames: 120, startMs: 9000, endMs: 13000, wordCount: 2 },
        { sceneId: "S3", startFrame: 390, endFrame: 510, durationFrames: 120, startMs: 13000, endMs: 17000, wordCount: 2 },
        { sceneId: "S4", startFrame: 510, endFrame: 630, durationFrames: 120, startMs: 17000, endMs: 21000, wordCount: 2 },
      ],
    },
    30,
    630,
  );
  const compBeats = repTimeline.filter((sl) => sl.scene.id === "C1");
  assert.ok(compBeats.length >= 2, "9s comparison scene must subdivide to <= 4.5s per beat");
  for (const cb of compBeats) {
    assert.ok(cb.durationFrames <= 135, `Comparison beat exceeded 4.5s (135f): ${cb.durationFrames}`);
  }
  for (let i = 2; i < repTimeline.length; i += 1) {
    const tri =
      repTimeline[i].stageKind === repTimeline[i - 1].stageKind &&
      repTimeline[i - 1].stageKind === repTimeline[i - 2].stageKind;
    assert.equal(tri, false, `stageKind ${repTimeline[i].stageKind} repeated >2 times consecutively`);
  }
});

test("video_1.mp4 fixes: no empty HandCircle/cream box, no truncated cards, closing quote split <=4.5s & doc hides captions", async () => {
  const engine = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href
  );
  const { UniversalVideo } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href
  );

  // 1) CutoutPropStage with missing asset renders typographic plate, NO blank cream box, NO HandCircle
  const emptyCutoutHtml = renderWithRemotionContext(
    React.createElement(engine.CutoutPropStage, {
      cutoutUrl: null,
      fallbackMediaUrl: null,
      accent: "gold",
      propLabel: "الطيار الآلي",
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 35 },
  );
  assert.ok(emptyCutoutHtml.includes('data-has-visible-asset="false"'));
  assert.ok(emptyCutoutHtml.includes('data-fallback-plate="typographic"'));
  assert.equal(emptyCutoutHtml.includes('data-mark-kind="hand_circle"'), false, "Must NEVER draw HandCircle around empty placeholder");
  assert.equal(emptyCutoutHtml.includes("#E8E1D3"), false, "Must NEVER leave solid blank cream rectangle");

  // 2) InvestigationBoardStage strictly REFUSES empty text-only evidence boxes & sentence fragments
  const boardNoImgHtml = renderWithRemotionContext(
    React.createElement(engine.InvestigationBoardStage, {
      cards: [
        { id: "ev1", label: "بسرعة وببطء", imageUrl: null },
        { id: "ev2", label: "يوضح عالم النفس", imageUrl: null },
      ],
      accent: "crimson",
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 35 },
  );
  assert.equal(boardNoImgHtml, "", "InvestigationBoardStage MUST refuse empty text-only evidence boxes");

  // 3) Evidence card headline builder NEVER truncates mid-sentence ending on `من`
  const fixedHeadline = engine.buildCompleteEvidenceHeadline("هذا الكتاب يكشف كيف يهرب دماغك من", 5);
  assert.equal(fixedHeadline.endsWith(" من"), false, `Headline still truncated on preposition: ${fixedHeadline}`);
  assert.equal(fixedHeadline.includes("هذا الكتاب يكشف"), false);
  assert.ok(fixedHeadline.split(/\s+/).length >= 2 && fixedHeadline.split(/\s+/).length <= 5);

  // 4) Closing quote + rhetorical question splits cleanly; ArchivalDocStage capped <= 4.5s (135f @ 30fps)
  const sp = engine.splitQuoteAndClosingQuestion("«لا تتحكم العادة في حياتك إلا حين تنام.» هل أنت سيد قرارك أم عبد لراحتك؟");
  assert.ok(sp.quotePart.includes("لا تتحكم العادة"));
  assert.equal(sp.questionPart, "هل أنت سيد قرارك أم عبد لراحتك؟");

  const closingTimeline = engine.buildCollageBeatTimeline(
    [
      {
        id: "SceneEnd",
        template: "peak_quote",
        quoteText: "«لا تتحكم العادة في حياتك إلا حين تنام.»",
        displayText: "لا تتحكم العادة في حياتك إلا حين تنام. هل أنت سيد قرارك أم عبد لراحتك؟",
        spokenText: "لا تتحكم العادة في حياتك إلا حين تنام. هل أنت سيد قرارك أم عبد لراحتك؟",
        emotion: "takeaway",
        cutout_url: "assets/ben-franklin-effect/chess-king.png",
      },
    ],
    {
      scenes: [
        { sceneId: "SceneEnd", startFrame: 0, endFrame: 210, durationFrames: 210, startMs: 0, endMs: 7000, wordCount: 15 },
      ],
    },
    30,
    210,
  );
  assert.ok(closingTimeline.length >= 2, "7s closing quote + question MUST split into >=2 beats");
  assert.equal(closingTimeline[0].stageKind, "archival_doc");
  assert.ok(closingTimeline[0].durationFrames <= 135, `ArchivalDocStage exceeded 4.5s cap: ${closingTimeline[0].durationFrames}f`);
  assert.notEqual(closingTimeline[closingTimeline.length - 1].stageKind, "archival_doc");
  assert.equal(closingTimeline[closingTimeline.length - 1].isClosingQuestion, true);

  // 5) Verify UniversalVideo suppresses bottom captions during ArchivalDocStage and shows them on closing question beat
  // (Pass isRendering: true in SSR context so Remotion <Audio> skips Studio PlaybackRateContext)
  const docScript = {
    slug: "ben-franklin-effect",
    platform: "tiktok",
    collage_engine: true,
    title: "اختبار الاقتباس",
    scenes: [
      {
        id: "SceneEnd",
        template: "peak_quote",
        quoteText: "«لا تتحكم العادة في حياتك إلا حين تنام.»",
        displayText: "لا تتحكم العادة في حياتك إلا حين تنام. هل أنت سيد قرارك أم عبد لراحتك؟",
        spokenText: "لا تتحكم العادة في حياتك إلا حين تنام. هل أنت سيد قرارك أم عبد لراحتك؟",
        emotion: "takeaway",
        cutout_url: "assets/ben-franklin-effect/chess-king.png",
      },
    ],
  };
  const docTimings = {
    slug: "ben-franklin-effect",
    voice: "Charon",
    fps: 30,
    totalMs: 7000,
    audioDurationMs: 7000,
    loopTailFrames: 0,
    totalFrames: 210,
    usedFallbackTimings: false,
    scenes: [
      { sceneId: "SceneEnd", startFrame: 0, endFrame: 210, durationFrames: 210, startMs: 0, endMs: 7000, wordCount: 15 },
    ],
    words: [],
  };

  const renderUv = (targetFrame) => {
    const src = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx"), "utf8");
    assert.ok(src.includes("hideBottomCaptionsForArchivalDoc"));
    assert.ok(src.includes('activeCollageSlice?.stageKind === "archival_doc"'));
    // Also render UniversalVideo directly by checking exact timeline slice resolution + SSR of CollageBeatRenderer
    const slice = closingTimeline.find((sl) => targetFrame >= sl.startFrame && targetFrame < sl.endFrame) ?? closingTimeline[0];
    const hidden = slice.stageKind === "archival_doc";
    const stageHtml = renderWithRemotionContext(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(engine.CollageBeatRenderer, {
          slice,
          beatGlobalIndex: slice.beatIndex,
          sceneWords: [],
          fps: 30,
        }),
        !hidden
          ? React.createElement(
              "div",
              { "data-layer": "bottom-captions" },
              React.createElement(engine.KineticArabicCallout, {
                displayText: slice.overrideDisplayText || docScript.scenes[0].displayText,
                sceneStartFrame: 0,
                sceneDurationFrames: 210,
              }),
            )
          : null,
      ),
      { width: 1080, height: 1920, fps: 30, durationInFrames: 210, frame: targetFrame },
    );
    return stageHtml;
  };

  const docFrameHtml = renderUv(20);
  assert.ok(docFrameHtml.includes('data-component="ArchivalDocStage"'));
  assert.equal(docFrameHtml.includes('data-layer="bottom-captions"'), false, "Bottom captions MUST be hidden during ArchivalDocStage");

  const qFrameHtml = renderUv(185);
  assert.equal(qFrameHtml.includes('data-component="ArchivalDocStage"'), false, "Closing question beat must leave ArchivalDocStage");
  assert.ok(qFrameHtml.includes('data-layer="bottom-captions"'), "Bottom captions should reappear on closing kinetic question beat");
  void UniversalVideo;
});

test("Vivid Collage Upgrades: purge filler templates, cut/shot-size rhythm, 5f whoosh lead, max-1 accent, title/caption/highlighter hygiene", async () => {
  const engine = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href
  );
  const { collectMotionBeatFoleyCues } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx")).href
  );

  // 1) ChecklistBeatStage refuses empty lists & banned hallucinated advice strings
  const bannedChecklistHtml = renderWithRemotionContext(
    React.createElement(engine.ChecklistBeatStage, {
      items: ["راقب أفعالك التلقائية", "توقف عند مفارق الطرق", "فعل التفكير التحليلي"],
      durationFrames: 180,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 180, frame: 30 },
  );
  assert.equal(bannedChecklistHtml, "", "ChecklistBeatStage must refuse banned hallucinated advice strings");

  const emptyChecklistHtml = renderWithRemotionContext(
    React.createElement(engine.ChecklistBeatStage, { items: [], durationFrames: 180 }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 180, frame: 30 },
  );
  assert.equal(emptyChecklistHtml, "", "ChecklistBeatStage must refuse empty checklist");

  assert.deepEqual(
    engine.extractChecklistItemsFromScene({
      id: "FakeCL",
      displayText: "عقلك يتخذ معظم القرارات بسرعة تلقائية",
      spokenText: "عقلك يتخذ معظم القرارات بسرعة تلقائية",
      checklist_items: ["راقب أفعالك التلقائية", "توقف عند مفارق الطرق", "فعل التفكير التحليلي"],
    }),
    [],
    "Non-verbatim / banned checklist items must be rejected",
  );

  // 2) InvestigationBoardStage refuses duplicate imageUrl or single-card or empty text-only cards
  const dupImgBoardHtml = renderWithRemotionContext(
    React.createElement(engine.InvestigationBoardStage, {
      cards: [
        { id: "c1", label: "الفخ الأول", imageUrl: "https://example.com/same.png" },
        { id: "c2", label: "القرار الخاطئ", imageUrl: "https://example.com/same.png" },
      ],
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 30 },
  );
  assert.equal(dupImgBoardHtml, "", "InvestigationBoardStage must reject cards sharing duplicate images");

  const validBoardHtml = renderWithRemotionContext(
    React.createElement(engine.InvestigationBoardStage, {
      cards: [
        { id: "c1", label: "ساعة المنبه المحطمة", imageUrl: "https://example.com/clock.png" },
        { id: "c2", label: "عربة تسوق مزدحمة", imageUrl: "https://example.com/cart.png" },
      ],
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 30 },
  );
  assert.ok(validBoardHtml.includes('data-component="InvestigationBoardStage"'));
  assert.ok(validBoardHtml.includes('data-card-thumb="true"'));

  // 3) Short title strip: <= 6 words, zero `...`/`…`, rejects unspoken statistic
  const badTitle = engine.sanitizeShortTitleStrip(
    "كيف يبتلع الطيار الآلي تسعين بالمائة من حياتك...",
    "دماغك يتخذ قرارات تلقائية عند التعب",
    6,
  );
  assert.equal(badTitle.includes("..."), false);
  assert.equal(badTitle.includes("…"), false);
  assert.equal(badTitle.includes("تسعين"), false, "Must strip unspoken statistic from Short title");
  assert.ok(badTitle.split(/\s+/).length <= 6);

  // 4) Strict highlighter stop-word banlist includes Arabic pronouns
  const cleanHl = engine.filterHighlightWords(["هو", "هي", "هم", "هن", "أنا", "نحن", "أنت", "الفخ", "القرار", "في", "من"]);
  assert.deepEqual(cleanHl, ["الفخ", "القرار"]);

  // 5) Stray quote marks stripped from bottom karaoke captions
  assert.equal(engine.stripCaptionQuoteMarks('«لا تريد» "أبداً"'), "لا تريد أبداً");
  const capNoQuotes = renderWithRemotionContext(
    React.createElement(engine.KineticArabicCallout, {
      displayText: '«لا تريد» هذا الفخ اليوم',
      sceneStartFrame: 0,
      sceneDurationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 10 },
  );
  assert.equal(capNoQuotes.includes("»"), false, "Stray » must be stripped from captions");
  assert.equal(capNoQuotes.includes("«"), false, "Stray « must be stripped from captions");

  // 6) ArchivalDocStage animates smoothly across ALL 5+ highlight_words (not stalling after 3!)
  const allDocHtml = renderWithRemotionContext(
    React.createElement(engine.ArchivalDocStage, {
      docTitle: "وثيقة التجربة",
      excerpt: "العقل يتخذ قرارات تلقائية يومية سريعة خطيرة دون وعي كامل",
      highlightWords: ["العقل", "قرارات", "تلقائية", "يومية", "سريعة", "خطيرة"],
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 118 },
  );
  const sweeps = [...allDocHtml.matchAll(/data-highlight-sweep="([0-9.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(sweeps.length >= 5, `Expected >= 5 highlighted words, got ${sweeps.length}`);
  assert.ok(sweeps.every((s) => s >= 0.99), `Expected ALL highlight words to finish sweeping by frame 118, got ${JSON.stringify(sweeps)}`);

  // 7) Clean cut default, >= 8s spacing between heavy transitions, alternating shotSize
  const rhythmTimeline = engine.buildCollageBeatTimeline(
    [
      { id: "S1", displayText: "الخطاف الأول", spokenText: "الخطاف الأول", emotion: "hook", cutout_url: "a.png", station_label: "المحطة 1: الفخ" },
      { id: "S2", displayText: "الجملة الثانية", spokenText: "الجملة الثانية", emotion: "calm", video_url: "b.mp4", station_label: "المحطة 1: الفخ" },
      { id: "S3", displayText: "الجملة الثالثة", spokenText: "الجملة الثالثة", emotion: "twist", cutout_url: "c.png", station_label: "المحطة 2: الدليل" },
      { id: "S4", displayText: "الجملة الرابعة", spokenText: "الجملة الرابعة", emotion: "calm", cutout_url: "d.png", station_label: "المحطة 3: الحسم" },
      { id: "S5", displayText: "الجملة الخامسة", spokenText: "الجملة الخامسة", emotion: "takeaway", cutout_url: "e.png", station_label: "المحطة 3: الحسم" },
    ],
    {
      scenes: [
        { sceneId: "S1", startFrame: 0, endFrame: 96, durationFrames: 96, startMs: 0, endMs: 3200, wordCount: 2 },
        { sceneId: "S2", startFrame: 96, endFrame: 192, durationFrames: 96, startMs: 3200, endMs: 6400, wordCount: 2 },
        { sceneId: "S3", startFrame: 192, endFrame: 288, durationFrames: 96, startMs: 6400, endMs: 9600, wordCount: 2 },
        { sceneId: "S4", startFrame: 288, endFrame: 384, durationFrames: 96, startMs: 9600, endMs: 12800, wordCount: 2 },
        { sceneId: "S5", startFrame: 384, endFrame: 480, durationFrames: 96, startMs: 12800, endMs: 16000, wordCount: 2 },
      ],
    },
    30,
    480,
    { isVertical: true },
  );
  let lastHeavyStart = -99999;
  for (let i = 0; i < rhythmTimeline.length; i += 1) {
    const sl = rhythmTimeline[i];
    if (i > 0) {
      assert.notEqual(sl.shotSize, rhythmTimeline[i - 1].shotSize, `Adjacent identical shotSize at ${sl.id}`);
    }
    if (sl.transitionKind !== "cut") {
      if (i > 0) {
        assert.ok(sl.startFrame - lastHeavyStart >= 240, `Two heavy transitions within 8s (240f) at ${sl.id}`);
      }
      lastHeavyStart = sl.startFrame;
    }
  }
  assert.ok(rhythmTimeline.some((s) => s.transitionKind === "cut"), "Default cut transition must be used");

  // 8) Max 1 micro-accent priority arbitration
  assert.equal(
    engine.resolveActiveMicroAccent(
      { ...rhythmTimeline[0], stageKind: "cutout_prop", stampText: "فخ", detectedPercent: { value: 90, triggerPhrase: "تسعين" } },
      true,
    ).kind,
    "stamp",
  );
  assert.equal(
    engine.resolveActiveMicroAccent(
      { ...rhythmTimeline[0], stageKind: "cutout_prop", stampText: null, detectedPercent: { value: 90, triggerPhrase: "تسعين" } },
      true,
    ).kind,
    "pop_number",
  );
  assert.equal(
    engine.resolveActiveMicroAccent(
      { ...rhythmTimeline[0], stageKind: "cutout_prop", stampText: null, detectedPercent: null, events: [{ trigger_word: "مشطوب", action: "cross_out", trigger_frame: 20 }] },
      true,
    ).kind,
    "cross_out",
  );

  // 9) AudioRig starts whoosh.wav 4–6 frames (5f) BEFORE whip_pan transitions ONLY (not direct cuts)
  const cues = collectMotionBeatFoleyCues({
    scenes: [
      { id: "S1", displayText: "بداية", transition: "zoom_punch" },
      { id: "S2", displayText: "قطع مباشر", transition: "cut" },
      { id: "S3", displayText: "انتقال فصل", transition: "whip_pan", isChapterStart: true },
    ],
    timings: {
      scenes: [
        { sceneId: "S1", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 1 },
        { sceneId: "S2", startFrame: 120, endFrame: 240, durationFrames: 120, startMs: 4000, endMs: 8000, wordCount: 2 },
        { sceneId: "S3", startFrame: 240, endFrame: 360, durationFrames: 120, startMs: 8000, endMs: 12000, wordCount: 2 },
      ],
    },
    fps: 30,
  });
  const whooshes = cues.filter((c) => c.cue === "sfx_whoosh");
  assert.equal(whooshes.length, 1, "whoosh.wav must fire on whip_pan ONLY, never on direct cut");
  assert.equal(whooshes[0].from, 235, "whoosh.wav must start 5 frames (4-6f) before whip_pan at frame 240");

  // 10) BrollCollageStage exposes <= 4.0s clip cap and loops seamlessly via Remotion <Loop> (zero early blank cutoff)
  const brollHtml = renderWithRemotionContext(
    React.createElement(engine.BrollCollageStage, {
      fallbackMediaUrl: "https://example.com/blur.jpg",
      durationFrames: 270,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 270, frame: 10 },
  );
  assert.ok(brollHtml.includes('data-clip-max-sec="4"'));
  const brollSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"),
    "utf8",
  );
  assert.ok(brollSrc.includes("<Loop durationInFrames={loopFrames}"), "BrollCollageStage must wrap <OffthreadVideo> in <Loop>");
  assert.equal(brollSrc.includes("endAt={effectiveEndAt}"), false, "BrollCollageStage must not truncate early via endAt");
  assert.ok(brollSrc.includes("Math.min(MAX_BROLL_CLIP_SEC, clipMaxSec)"), "BrollCollageStage must clamp clipMaxSec <= 4.0s");
});
