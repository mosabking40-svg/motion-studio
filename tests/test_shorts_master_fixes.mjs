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
  { width = 1080, height = 1920, fps = 30, durationInFrames = 936, frame = 660 } = {},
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
      id: "shorts-master-fix-test",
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
      frame: { "shorts-master-fix-test": frame },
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
      frameRef: { current: { "shorts-master-fix-test": frame } },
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

const loadEngine = async () =>
  import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href);
const loadUniversal = async () =>
  import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href);

test("Fix 1: 31s multi-scene Short keeps active karaoke captions across 19s–30s whenever ArchivalDocStage is inactive", async () => {
  const engine = await loadEngine();
  const { shouldRenderBottomCaptionScene } = await loadUniversal();

  const fps = 30;
  const totalFrames = 31 * fps; // 930 frames (31s)
  const scenes = [
    {
      id: "Scene01",
      archetype: "hook-card",
      template: "hook",
      displayText: "عقلك الخفي يقودك كالدمية في كل قرار تاتخذه يوميا",
      spokenText: "عقلك الخفي يقودك كالدمية في كل قرار تتخذه يوميا",
      station_label: "المحطة 2: الدليل",
      cutout_url: "assets/demo/hook-puppet_cutout.png",
    },
    {
      id: "Scene02",
      archetype: "author-quote",
      template: "document_highlighter",
      displayText: "كل قرار تاتخذه تلقائيا يستهلك طاقتك دون أن تشعر",
      spokenText: "كل قرار تتخذه تلقائيا يستهلك طاقتك دون أن تشعر",
      quoteText: "كل قرار تاتخذه تلقائيا يستهلك طاقتك دون أن تشعر",
      station_label: "المحطة 2: الدليل",
    },
    {
      id: "Scene03",
      archetype: "RealWorldCardScene",
      template: "cutout_story",
      displayText: "أكد تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية تماما",
      spokenText: "أكد تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية تماما",
      station_label: "المحطة 2: الدليل",
      video_url: "assets/demo/chess.mp4",
    },
    {
      id: "Scene04",
      // Reproduces the exact root cause: postprocess stamped peak_quote onto a 12s 4-item list final scene!
      archetype: "peak_quote",
      template: "pause_dossier",
      hookHeadline: "ملف سري • 4 علامات",
      displayText: "الشراء التلقائي دون حاجة، تكرار نفس الأخطاء المهنية، نسيان تفاصيل الطريق، والاعتقاد بأنك تملك كل الأجوبة",
      spokenText: "الشراء التلقائي دون حاجة، تكرار نفس الأخطاء المهنية، نسيان تفاصيل الطريق، والاعتقاد بأنك تملك كل الأجوبة",
      station_label: "المحطة 4: المثال",
      video_url: "assets/demo/antique-book.mp4",
      cutout_url: "assets/demo/antique-book_cutout.png",
    },
  ];
  const timings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 150, durationFrames: 150, startMs: 0, endMs: 5000, wordCount: 9 },
      { sceneId: "Scene02", startFrame: 150, endFrame: 270, durationFrames: 120, startMs: 5000, endMs: 9000, wordCount: 8 },
      { sceneId: "Scene03", startFrame: 270, endFrame: 570, durationFrames: 300, startMs: 9000, endMs: 19000, wordCount: 10 },
      { sceneId: "Scene04", startFrame: 570, endFrame: 930, durationFrames: 360, startMs: 19000, endMs: 31000, wordCount: 15 },
    ],
  };

  const timeline = engine.buildCollageBeatTimeline(scenes, timings, fps, totalFrames, { isVertical: true });
  assert.ok(timeline.length >= 4);

  // Verify every single second from 19s to 30s (final 35% of the Short) is NOT archival_doc
  // and emits active rendered karaoke captions!
  for (let sec = 19; sec <= 30; sec += 1) {
    const f = sec * fps;
    const slice = timeline.find((sl) => f >= sl.startFrame && f < sl.endFrame);
    assert.ok(slice, `Missing slice at ${sec}s (frame ${f})`);
    assert.notEqual(slice.stageKind, "archival_doc", `Unexpected archival_doc at ${sec}s`);

    const showCap = shouldRenderBottomCaptionScene({
      isLandscape: false,
      useCollageCaptions: true,
      stageKind: slice.stageKind,
      isClosingQuestion: slice.isClosingQuestion,
      scene: slice.scene,
      displayText: slice.scene.displayText,
    });
    assert.equal(showCap, true, `Captions vanished at ${sec}s (stageKind=${slice.stageKind}, archetype=${slice.scene.archetype})`);

    const capHtml = renderWithRemotionContext(
      React.createElement(engine.KineticArabicCallout, {
        displayText: slice.scene.displayText,
        sceneStartFrame: slice.startFrame,
        sceneDurationFrames: slice.durationFrames,
        accent: slice.accent,
      }),
      { width: 1080, height: 1920, fps, durationInFrames: totalFrames, frame: f },
    );
    assert.ok(capHtml.includes('data-component="KineticArabicCallout"'), `Missing rendered caption markup at ${sec}s`);
    assert.ok(capHtml.length > 200, `Empty caption markup at ${sec}s`);
  }

  // Verify captions STILL hide properly during ArchivalDocStage (00:05–00:08)
  const docSlice = timeline.find((sl) => 6 * fps >= sl.startFrame && 6 * fps < sl.endFrame);
  assert.equal(docSlice?.stageKind, "archival_doc");
  assert.equal(
    shouldRenderBottomCaptionScene({
      isLandscape: false,
      useCollageCaptions: true,
      stageKind: docSlice.stageKind,
      isClosingQuestion: false,
      scene: docSlice.scene,
      displayText: docSlice.scene.displayText,
    }),
    false,
    "Bottom captions must stay suppressed while ArchivalDocStage is active",
  );
});

test("Fix 2: Consecutive asset reuse is strictly banned & 4-item Arabic list triggers ChecklistBeatStage with progression", async () => {
  const engine = await loadEngine();

  const fps = 30;
  const listNarration =
    "الشراء التلقائي دون حاجة، تكرار نفس الأخطاء المهنية، نسيان تفاصيل الطريق، والاعتقاد بأنك تملك كل الأجوبة";
  const extracted = engine.extractChecklistItemsFromScene({
    id: "SList",
    displayText: listNarration,
    spokenText: listNarration,
    hookHeadline: "ملف سري • 4 علامات",
    emotion: "tension",
  });
  assert.equal(extracted.length, 4, `Expected 4 extracted checklist items, got ${JSON.stringify(extracted)}`);

  const scenes = [
    {
      id: "Scene01",
      displayText: "لقطة كتاب",
      spokenText: "لقطة كتاب",
      emotion: "tension",
      visual_mode: "broll_video",
      video_url: "assets/demo/antique-book.mp4",
      media_url: "assets/demo/antique-book.jpg",
    },
    {
      id: "Scene02",
      displayText: listNarration,
      spokenText: listNarration,
      emotion: "tension",
      template: "pause_dossier",
      hookHeadline: "ملف سري • 4 علامات",
      video_url: "assets/demo/antique-book.mp4",
      cutout_url: "assets/demo/antique-book_cutout.png",
      media_url: "assets/demo/antique-book.jpg",
    },
  ];
  const timings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 2 },
      { sceneId: "Scene02", startFrame: 120, endFrame: 480, durationFrames: 360, startMs: 4000, endMs: 16000, wordCount: 15 },
    ],
  };

  const timeline = engine.buildCollageBeatTimeline(scenes, timings, fps, 480, { isVertical: true });
  const listSlice = timeline.find((sl) => sl.scene.id === "Scene02");
  // FIX 3: Vertical Shorts replace static dark list cards (`checklist_beat`) with dynamic `vector_prism`!
  assert.equal(listSlice?.stageKind, "vector_prism", "4-item list on vertical Short must upgrade to vector_prism instead of static dark list card");
  assert.ok((listSlice?.motionSpec?.nodes?.length ?? 0) >= 3);

  // Verify NO consecutive slices repeat the exact same videoUrl / mediaUrl / cutoutUrl
  for (let i = 1; i < timeline.length; i += 1) {
    const prev = timeline[i - 1];
    const cur = timeline[i];
    if (prev.videoUrl && cur.videoUrl) {
      assert.notEqual(
        engine.extractAssetDedupKey(prev.videoUrl),
        engine.extractAssetDedupKey(cur.videoUrl),
        `Consecutive slices ${prev.id} and ${cur.id} repeated videoUrl`,
      );
    }
    if (prev.mediaUrl && cur.mediaUrl) {
      assert.notEqual(
        engine.extractAssetDedupKey(prev.mediaUrl),
        engine.extractAssetDedupKey(cur.mediaUrl),
        `Consecutive slices ${prev.id} and ${cur.id} repeated mediaUrl`,
      );
    }
    if (prev.cutoutUrl && cur.cutoutUrl) {
      assert.notEqual(
        engine.extractAssetDedupKey(prev.cutoutUrl),
        engine.extractAssetDedupKey(cur.cutoutUrl),
        `Consecutive slices ${prev.id} and ${cur.id} repeated cutoutUrl`,
      );
    }
  }

  // Verify ChecklistBeatStage highlights distinct active items (01 -> 02 -> 03 -> 04) over 12 seconds
  const activeIndices = new Set();
  for (const localF of [15, 115, 215, 315]) {
    const html = renderWithRemotionContext(
      React.createElement(engine.ChecklistBeatStage, {
        items: extracted,
        title: "ملف سري • 4 علامات",
        accent: "crimson",
        durationFrames: 360,
      }),
      { width: 1080, height: 1920, fps, durationInFrames: 360, frame: localF },
    );
    assert.ok(html.includes('data-component="ChecklistBeatStage"'));
    assert.ok(html.includes('data-item-count="4"'));
    assert.ok(html.includes("01") && html.includes("04"));
    const m = html.match(/data-active-index="(\d+)"/);
    assert.ok(m, "ChecklistBeatStage missing data-active-index");
    activeIndices.add(Number(m[1]));
  }
  assert.deepEqual([...activeIndices].sort(), [0, 1, 2, 3], "Checklist must progress through all 4 cards 0..3");
});

test("Fix 3: Arabic typo تاتخذه normalizes to تتخذه across captions & ArchivalDocStage", async () => {
  const engine = await loadEngine();

  assert.equal(
    engine.normalizeArabicDisplayTypos("في كل قرار تاتخذه اليوم أو ياتخذه غيرك"),
    "في كل قرار تتخذه اليوم أو يتخذه غيرك",
  );
  assert.equal(engine.normalizeArabicDisplayTypos("تأتخذه بسرعة"), "تتخذه بسرعة");
  assert.equal(engine.normalizeArabicDisplayTypos("تاتخذ قراراً"), "تتخذ قراراً");

  // Check at frame 62 where chunk 1 containing "تتخذه" is actively spoken
  const capHtml = renderWithRemotionContext(
    React.createElement(engine.KineticArabicCallout, {
      displayText: "في كل قرار تاتخذه اليوم",
      sceneStartFrame: 0,
      sceneDurationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 62 },
  );
  assert.ok(capHtml.includes("تتخذه"), "Expected normalized تتخذه in caption output");
  assert.equal(capHtml.includes("تاتخذه"), false, "Misspelled تاتخذه must never render in captions");

  const docHtml = renderWithRemotionContext(
    React.createElement(engine.ArchivalDocStage, {
      docTitle: "ملف سري",
      excerpt: "كل قرار تاتخذه يستهلك طاقتك",
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(docHtml.includes("تتخذه"), "Expected normalized تتخذه in ArchivalDocStage");
  assert.equal(docHtml.includes("تاتخذه"), false, "Misspelled تاتخذه must never render in ArchivalDocStage");
});

test("Fix 4: Spoken تسعين بالمائة / 90% auto-triggers WordSyncedPercentBadge & rejects الدليل as card title", async () => {
  const engine = await loadEngine();

  const pSpoken = engine.extractArabicSpokenPercentage("أكد تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية");
  assert.equal(pSpoken?.value, 90);
  const pDigit = engine.extractArabicSpokenPercentage("أثبتت الدراسة أن 43% من العادات تتكرر");
  assert.equal(pDigit?.value, 43);

  const badgeHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedPercentBadge, {
      value: 90,
      triggerPhrase: "تسعين",
      label: "من القرارات",
      sceneWords: [
        { word: "أن", sceneId: "S3", startMs: 0, endMs: 300, startFrame: 0, endFrame: 9 },
        { word: "تسعين", sceneId: "S3", startMs: 400, endMs: 900, startFrame: 12, endFrame: 27 },
        { word: "بالمائة", sceneId: "S3", startMs: 950, endMs: 1400, startFrame: 28, endFrame: 42 },
      ],
      sceneStartFrame: 0,
      durationFrames: 120,
      accent: "gold",
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 36 },
  );
  assert.ok(badgeHtml.includes('data-component="WordSyncedPercentBadge"'));
  assert.ok(badgeHtml.includes("90%"));

  // Before the word "تسعين" is spoken (frame 4), badge stays hidden so it pops synced to speech
  const preHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedPercentBadge, {
      value: 90,
      triggerPhrase: "تسعين",
      sceneWords: [
        { word: "أن", sceneId: "S3", startMs: 0, endMs: 300, startFrame: 0, endFrame: 9 },
        { word: "تسعين", sceneId: "S3", startMs: 400, endMs: 900, startFrame: 12, endFrame: 27 },
      ],
      sceneStartFrame: 0,
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 4 },
  );
  assert.equal(preHtml, "", "Percent badge must pop synced to spoken word, not before it");

  // Generic placeholder titles strictly rejected
  for (const banned of ["الدليل", "دليل", "مشهد", "نص", "عنصر", "المحطة 2: الدليل"]) {
    assert.equal(engine.isGenericPlaceholderCardTitle(banned), true, `${banned} must be rejected`);
  }

  const concreteTitle = engine.buildConcreteEvidenceCardTitle({
    id: "S3-b0",
    scene: {
      id: "S3",
      displayText: "كشفت دراسة تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية",
      spokenText: "كشفت دراسة تيموثي ويلسون أن تسعين بالمائة من قراراتك تلقائية",
      station_label: "المحطة 2: الدليل",
      emotion: "revelation",
    },
    sceneIndex: 2,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 120,
    durationFrames: 120,
    stageKind: "investigation_board",
    transitionKind: "whip_pan",
    accent: "gold",
    stationLabel: "المحطة 2: الدليل",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: null,
    detectedPercent: { value: 90, triggerPhrase: "تسعين" },
  });
  assert.ok(concreteTitle.includes("تيموثي ويلسون"), `Expected author name, got: ${concreteTitle}`);
  assert.ok(concreteTitle.includes("90%"), `Expected 90% in title, got: ${concreteTitle}`);
  assert.equal(engine.isGenericPlaceholderCardTitle(concreteTitle), false);

  const boardHtml = renderWithRemotionContext(
    React.createElement(engine.InvestigationBoardStage, {
      cards: [{ id: "ev1", label: "الدليل" }],
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 35 },
  );
  assert.equal(boardHtml, "", "Board must refuse bare generic / empty text-only cards");
});

test("Fix 5: Vertical Short station pills are strictly sequential (1, 2, 3) with zero gaps & Broll safe margins >=48x64", async () => {
  const engine = await loadEngine();

  const scenes = [
    { id: "S1", displayText: "الفخ الأول", spokenText: "الفخ الأول", emotion: "hook", station_label: "المحطة 2: الدليل" },
    { id: "S2", displayText: "المثال العملي", spokenText: "المثال العملي", emotion: "tension", station_label: "المحطة 4: المثال" },
    { id: "S3", displayText: "الحسم الأخير", spokenText: "الحسم الأخير", emotion: "revelation", station_label: "المحطة 6: الحسم" },
    { id: "S4", displayText: "الخلاصة الأخيرة", spokenText: "الخلاصة الأخيرة", emotion: "takeaway", station_label: "" },
  ];
  const timings = {
    scenes: [
      { sceneId: "S1", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 2 },
      { sceneId: "S2", startFrame: 120, endFrame: 240, durationFrames: 120, startMs: 4000, endMs: 8000, wordCount: 2 },
      { sceneId: "S3", startFrame: 240, endFrame: 360, durationFrames: 120, startMs: 8000, endMs: 12000, wordCount: 2 },
      { sceneId: "S4", startFrame: 360, endFrame: 480, durationFrames: 120, startMs: 12000, endMs: 16000, wordCount: 2 },
    ],
  };

  const timeline = engine.buildCollageBeatTimeline(scenes, timings, 30, 480, { isVertical: true });
  assert.equal(timeline.find((sl) => sl.scene.id === "S1")?.stationLabel, "المحطة 1: الدليل");
  assert.equal(timeline.find((sl) => sl.scene.id === "S2")?.stationLabel, "المحطة 2: المثال");
  assert.equal(timeline.find((sl) => sl.scene.id === "S3")?.stationLabel, "المحطة 3: الحسم");
  // Final beat with blank station_label cleanly carries forward the last valid station pill!
  assert.equal(timeline[timeline.length - 1].stationLabel, "المحطة 3: الحسم");

  // BrollCollageStage vertical Short renders 100% full-bleed with ZERO plate-label clutter chrome
  const fullBleedHtml = renderWithRemotionContext(
    React.createElement(engine.BrollCollageStage, {
      fallbackMediaUrl: "https://example.com/poster.jpg",
      plateLabel: "ملف سري • 4 علامات",
      framed: false,
      durationFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 30 },
  );
  assert.equal(fullBleedHtml.includes('data-full-bleed="true"'), true);
  assert.equal(fullBleedHtml.includes('data-layer="broll-plate-label"'), false, "Vertical Short B-roll must omit plate-label chrome");
});

test("Final Polish QA: ban empty أثر box, ban invented +38/+48 counters, RTL subtitle padding, doc parity, closing فهل split & TTS failover", async () => {
  const engine = await loadEngine();
  const voiceMod = await import(pathToFileURL(path.join(REPO_ROOT, "scripts/generate-voice.mjs")).href);

  // 1) NO "أثر" / "أَثَر" text-only placeholder box renders in CutoutPropStage
  for (const propLabel of [null, "", "أثر", "أَثَر"]) {
    const html = renderWithRemotionContext(
      React.createElement(engine.CutoutPropStage, {
        cutoutUrl: null,
        fallbackMediaUrl: null,
        propLabel,
        durationFrames: 90,
      }),
      { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
    );
    assert.equal(html.includes("أَثَر"), false, `Unexpected أَثَر box for propLabel=${propLabel}`);
    assert.equal(html.includes("data-fallback-plate=\"typographic\""), false, "Must not render blank fallback plate");
  }

  // 2) WordSyncedDataHUD refuses invented +38 / +48 when spoken narration has zero numbers
  const noNumSpoken = "يرفع المبيعات بنسبة ضخمة";
  assert.equal(
    engine.parseMetricFromArabicText(noNumSpoken, { to: 38, prefix: "+", suffix: "%" }),
    null,
    "Must reject invented +38 when narration contains zero numbers",
  );
  const blockedHudHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedDataHUD, {
      statData: { value: 48, prefix: "+", suffix: "%", unitLabel: "زيادة في القرارات المتسرعة" },
      fallbackText: noNumSpoken,
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 45 },
  );
  assert.equal(blockedHudHtml, "", "WordSyncedDataHUD must return empty when number is not spoken");

  // Real spoken number (200) renders cleanly with padded unclipped RTL subtitle box
  const realHudHtml = renderWithRemotionContext(
    React.createElement(engine.WordSyncedDataHUD, {
      statData: { value: 200, unitLabel: "زيادة في القرارات المتسرعة" },
      fallbackText: "السعر الأصلي 200 مشطوب",
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 45 },
  );
  assert.ok(realHudHtml.includes("200"));
  assert.ok(realHudHtml.includes("زيادة في القرارات المتسرعة"));
  assert.ok(realHudHtml.includes("overflow:visible"), "RTL subtitle container must prevent letter clipping");

  // 3) Ungrounded "المصدر العلمي" / book title rejected when spoken text has no study/book cue
  assert.equal(engine.isCitationOrBookGrounded("المصدر العلمي", "هذا السعر الأول يخدع عقلك"), false);
  assert.equal(engine.isCitationOrBookGrounded("المتوقع غير العقلاني", "هذا السعر الأول يخدع عقلك"), false);
  assert.equal(engine.isCitationOrBookGrounded("المصدر العلمي", "كشفت دراسة علمية حديثة هذا التأثير"), true);

  // 4) Closing rhetorical question starting with فهل splits out of ArchivalDocStage with فخ stamp
  const splitRes = engine.splitQuoteAndClosingQuestion(
    "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
  );
  assert.equal(splitRes.quotePart, "المعيار ليس السعر الحقيقي بل ما تدفع");
  assert.equal(splitRes.questionPart, "فهل وقعت في هذا الفخ مؤخراً؟");

  const docTl = engine.buildCollageBeatTimeline(
    [
      {
        id: "SLast",
        template: "peak_quote",
        displayText: "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
        spokenText: "المعيار ليس السعر الحقيقي بل ما تدفع. فهل وقعت في هذا الفخ مؤخراً؟",
        quoteText: "المعيار ليس السعر الحقيقي بل ما تدفع فعلياً من جيبك",
        cutout_url: "assets/demo/tag_cutout.png",
      },
    ],
    {
      scenes: [{ sceneId: "SLast", startFrame: 0, endFrame: 150, durationFrames: 150, startMs: 0, endMs: 5000, wordCount: 13 }],
    },
    30,
    150,
    { isVertical: true },
  );
  assert.ok(docTl.length >= 2, "Closing question beat must split out of ArchivalDocStage");
  assert.equal(docTl[0].stageKind, "archival_doc");
  assert.equal(docTl[0].overrideDisplayText, "المعيار ليس السعر الحقيقي بل ما تدفع", "Doc must match spoken narration verbatim");
  assert.equal(docTl[docTl.length - 1].isClosingQuestion, true);
  assert.equal(docTl[docTl.length - 1].stampText, null, "Vertical Short closing question must have ZERO corner stamps");

  // 5) Selective tashkeel post-filter & voice fallback chain to raw Charon
  assert.equal(voiceMod.stripFinalCaseEndings("ريالٍ مشطوبٍ،"), "ريال مشطوب،");
  assert.equal(voiceMod.stripFinalCaseEndings("يُشطَبُ"), "يُشطَب");
  assert.deepEqual(voiceMod.resolveVoicePreferenceOrder("", {}, ""), ["Orus", "Achird", "Fenrir", "Charon"]);

  const seenNodeVoices = [];
  const tmpWavPath = path.join(REPO_ROOT, "tests", ".tmp-voice-fallback-test.wav");
  try {
    const fakeWav = Buffer.alloc(1024);
    fakeWav.write("RIFF", 0);
    fakeWav.write("WAVE", 8);
    const label = await voiceMod.synthesizeGeminiTtsNode(
      "ريالٍ مشطوبٍ، السعر يُشطَبُ هنا",
      tmpWavPath,
      ["fake-key"],
      "Orus",
      "narrative_steady",
      {
        modelsOverride: ["gemini-2.5-flash-preview-tts"],
        fetchImpl: async (_url, opts) => {
          const parsed = JSON.parse(opts.body);
          const v = parsed.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName;
          const hasStyle = parsed.contents[0].parts[0].text.includes("storyteller");
          seenNodeVoices.push(`${v}:${hasStyle ? "style" : "raw"}`);
          if (v === "Charon" && !hasStyle) {
            return {
              ok: true,
              json: async () => ({
                candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: fakeWav.toString("base64") } }] } }],
              }),
            };
          }
          return { ok: false, status: 400, text: async () => "simulated voice/style failure" };
        },
      },
    );
    assert.equal(label, "gemini-tts:gemini-2.5-flash-preview-tts:Charon:raw");
    assert.equal(seenNodeVoices[0], "Orus:style");
    assert.equal(seenNodeVoices[seenNodeVoices.length - 1], "Charon:raw");
  } finally {
    if (fs.existsSync(tmpWavPath)) fs.unlinkSync(tmpWavPath);
  }
});

test("Shorts QA 4 Fixes: episode-wide zero reuse, stamp <=2 words / <=14 chars & no unspoken book title, continuous 4s karaoke progression", async () => {
  const engine = await loadEngine();
  const kinetic = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ArabicKineticText.tsx")).href
  );

  const fps = 30;
  // (c) Zero duplication episode-wide across non-adjacent scenes in a vertical Short
  const shortScenes = [
    {
      id: "Scene01",
      displayText: "لقطة شارع ليلي",
      spokenText: "لقطة شارع ليلي",
      emotion: "hook",
      visual_mode: "broll_video",
      video_url: "assets/s/traffic.mp4",
      stamp_text: "فخ",
    },
    {
      id: "Scene02",
      displayText: "ميزان العدالة الذهبي",
      spokenText: "ميزان العدالة الذهبي",
      emotion: "tension",
      visual_mode: "cutout_prop",
      cutout_url: "assets/s/scale_cutout.png",
      bookTitle: "التفكير، بسرعة وببطء",
      stamp_text: "التفكير، بسرعة وببطء",
    },
    {
      id: "Scene03",
      displayText: "مشهد غير متجاور يكرر نفس الفيديو",
      spokenText: "مشهد غير متجاور يكرر نفس الفيديو",
      emotion: "revelation",
      visual_mode: "broll_video",
      video_url: "assets/s/traffic.mp4",
    },
    {
      id: "Scene04",
      displayText: "مشهد غير متجاور يكرر نفس الميزان",
      spokenText: "مشهد غير متجاور يكرر نفس الميزان",
      emotion: "takeaway",
      visual_mode: "cutout_prop",
      cutout_url: "assets/s/scale_cutout.png",
    },
  ];
  const shortTimings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 3 },
      { sceneId: "Scene02", startFrame: 120, endFrame: 240, durationFrames: 120, startMs: 4000, endMs: 8000, wordCount: 3 },
      { sceneId: "Scene03", startFrame: 240, endFrame: 360, durationFrames: 120, startMs: 8000, endMs: 12000, wordCount: 6 },
      { sceneId: "Scene04", startFrame: 360, endFrame: 480, durationFrames: 120, startMs: 12000, endMs: 16000, wordCount: 6 },
    ],
  };

  const tl = engine.buildCollageBeatTimeline(shortScenes, shortTimings, fps, 480, { isVertical: true });
  const seenVideos = new Set();
  const seenCutouts = new Set();
  const seenMedia = new Set();
  for (const sl of tl) {
    if (sl.videoUrl) {
      const k = engine.extractAssetDedupKey(sl.videoUrl);
      assert.equal(seenVideos.has(k), false, `Duplicate videoUrl ${sl.videoUrl} reused in Short at ${sl.id}`);
      seenVideos.add(k);
    }
    if (sl.cutoutUrl) {
      const k = engine.extractAssetDedupKey(sl.cutoutUrl);
      assert.equal(seenCutouts.has(k), false, `Duplicate cutoutUrl ${sl.cutoutUrl} reused in Short at ${sl.id}`);
      seenCutouts.add(k);
    }
    if (sl.mediaUrl) {
      const k = engine.extractAssetDedupKey(sl.mediaUrl);
      assert.equal(seenMedia.has(k), false, `Duplicate mediaUrl ${sl.mediaUrl} reused in Short at ${sl.id}`);
      seenMedia.add(k);
    }
  }

  // (d) Stamp max length <= 2 words (<= 14 chars) and unspoken book title blocked
  assert.equal(engine.sanitizeStampText("التفكير، بسرعة وببطء", "هذا القرار يحدث تلقائيا", "التفكير، بسرعة وببطء"), null);
  assert.equal(engine.sanitizeStampText("القرارات التلقائية", "هذا القرار يحدث تلقائيا"), null);
  assert.equal(engine.sanitizeStampText("فخ", "هذا فخ شائع"), "فخ");
  assert.equal(engine.sanitizeStampText("حقيقة مرة", "هذه حقيقة مرة"), "حقيقة مرة");
  const bookSlice = tl.find((s) => s.scene.id === "Scene02");
  assert.equal(bookSlice?.stampText, null, "Unspoken book title stamp must be stripped from slice");
  const longStampHtml = renderWithRemotionContext(
    React.createElement(engine.StampOverlay, {
      stampText: "التفكير، بسرعة وببطء",
      accent: "crimson",
      sceneStartFrame: 0,
      fallbackLocalFrame: 0,
    }),
    { width: 1080, height: 1920, fps, durationInFrames: 90, frame: 10 },
  );
  assert.equal(longStampHtml, "", "StampOverlay must refuse stamps >2 words or >14 chars");

  // (e) Continuous karaoke word progression across 4s B-roll beat (10s..14s) with zero stalled highlight or dropped trailing words
  const sentence = "وكيف يحول حياتك إلى سلسلة من الأفعال التلقائية";
  const words = sentence.split(" ");
  const sceneStartFrame = 10 * fps; // 300
  const sceneDurFrames = 4 * fps; // 120 (10s..14s)

  // Case 1: Slightly-early global word_timings (9800ms vs 10000ms) MUST NOT double-offset to 19800ms!
  const slightlyEarlyGlobal = words.map((w, i) => ({
    text: w,
    startMs: 9800 + i * 480,
    endMs: 9800 + i * 480 + 420,
  }));
  const resolvedGlobal = kinetic.resolveSceneWordTimings([], slightlyEarlyGlobal, "S3", sceneStartFrame, fps, sceneDurFrames);
  assert.ok(resolvedGlobal[0].startFrame < sceneStartFrame + 15, `Global timestamps got wrongly double-offset: ${resolvedGlobal[0].startFrame}`);
  assert.ok(resolvedGlobal[resolvedGlobal.length - 1].startFrame < sceneStartFrame + sceneDurFrames);

  // Case 2: Stalled first word (وكيف spanning 3.1s) gets rebalanced so trailing "من الأفعال التلقائية" renders cleanly
  const stalledTimings = [
    { text: "وكيف", startMs: 10000, endMs: 13100 },
    { text: "يحول", startMs: 13120, endMs: 13220 },
    { text: "حياتك", startMs: 13240, endMs: 13340 },
    { text: "إلى", startMs: 13360, endMs: 13440 },
    { text: "سلسلة", startMs: 13460, endMs: 13560 },
    { text: "من", startMs: 13580, endMs: 13660 },
    { text: "الأفعال", startMs: 13680, endMs: 13800 },
    { text: "التلقائية", startMs: 13820, endMs: 13960 },
  ];
  const activeWordsSeen = new Set();
  const renderedChunks = [];
  for (let offset = 0; offset < sceneDurFrames; offset += 8) {
    // Without a Remotion <Sequence> wrapper, useCurrentFrame() reads localFrame directly
    const html = renderWithRemotionContext(
      React.createElement(engine.KineticArabicCallout, {
        displayText: sentence,
        wordTimings: stalledTimings,
        sceneId: "S3",
        sceneStartFrame,
        sceneDurationFrames: sceneDurFrames,
      }),
      { width: 1080, height: 1920, fps, durationInFrames: 600, frame: offset },
    );
    renderedChunks.push(html);
    const activeMatch = html.match(/data-active-word="true"[^>]*>.*?<span[^>]*>([^<]+)<\/span>/);
    if (activeMatch) activeWordsSeen.add(activeMatch[1]);
  }
  assert.ok(activeWordsSeen.size >= 5, `Karaoke highlight stalled! Only saw active words: ${[...activeWordsSeen].join(", ")}`);
  const sawAllTrailingWords =
    renderedChunks.some((h) => h.includes("من")) &&
    renderedChunks.some((h) => h.includes("الأفعال")) &&
    renderedChunks.some((h) => h.includes("التلقائية"));
  assert.equal(sawAllTrailingWords, true, "Trailing words 'من الأفعال التلقائية' were dropped across 2-3 word TikTok safe-zone chunks!");

  // Case 3: Manifest entries using `word` instead of `text` still align cleanly without dropping words
  const wordKeyEntries = words.map((w, i) => ({
    word: w,
    startMs: i * 480,
    endMs: i * 480 + 400,
  }));
  const resolvedLocalWordKey = kinetic.resolveSceneWordTimings([], wordKeyEntries, "S3", sceneStartFrame, fps, sceneDurFrames);
  assert.equal(resolvedLocalWordKey.length, words.length);
  assert.equal(resolvedLocalWordKey[0].word, "وكيف");
  assert.ok(resolvedLocalWordKey[0].startFrame >= sceneStartFrame && resolvedLocalWordKey[0].startFrame <= sceneStartFrame + 5);
});
