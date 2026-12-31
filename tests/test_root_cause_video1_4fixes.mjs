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
  { width = 1080, height = 1920, fps = 30, durationInFrames = 1050, frame = 0 } = {},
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
      id: "root-cause-35s-test",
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
      frame: { "root-cause-35s-test": frame },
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
      frameRef: { current: { "root-cause-35s-test": frame } },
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
const loadAudio = async () =>
  import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx")).href);
const loadVoice = async () =>
  import(pathToFileURL(path.join(REPO_ROOT, "scripts/generate-voice.mjs")).href);

function build35sBoundariesFixture(fps = 30) {
  const durationInFrames = 35 * fps; // 1050 frames
  const scenes = [
    {
      id: "Scene01",
      archetype: "hook-card",
      template: "hook",
      displayText: "طيبتك الزائدة في العلاقات تجعلك هدفا سهلا للاستغلال",
      spokenText: "طيبتك الزائدة في العلاقات تجعلك هدفا سهلا للاستغلال",
      emotion: "hook",
      visual_mode: "cutout_prop",
      cutout_url: "assets/test/hand_stop_cutout.png",
      station_label: "المحطة 1: الحدود",
      stamp_text: "فخ",
      highlight_words: ["في", "الزائدة", "للاستغلال"],
    },
    {
      id: "Scene02",
      archetype: "author-quote",
      template: "document_highlighter",
      displayText: "من لا يضع حدودا واضحة يعطي الآخرين إذنا مفتوحا لتجاوزه",
      spokenText: "من لا يضع حدودا واضحة يعطي الآخرين إذنا مفتوحا لتجاوزه",
      quoteText: "من لا يضع حدودا واضحة يعطي الآخرين إذنا مفتوحا لتجاوزه",
      emotion: "tension",
      station_label: "المحطة 2: الدليل",
      stamp_text: "ملف 64",
      highlight_words: ["حدودا", "في", "لتجاوزه"],
    },
    {
      id: "Scene03",
      archetype: "author-quote",
      template: "peak_quote",
      displayText: "الموافقة على كل طلب تسرق وقتك وتضعف احترامك لنفسك",
      spokenText: "الموافقة على كل طلب تسرق وقتك وتضعف احترامك لنفسك",
      quoteText: "الموافقة على كل طلب تسرق وقتك وتضعف احترامك لنفسك",
      emotion: "revelation",
      cutout_url: "assets/test/weights_cutout.png",
      station_label: "المحطة 2: الدليل",
      stamp_text: "حقيقة",
    },
    {
      id: "Scene04",
      archetype: "RealityTensionScene",
      template: "cutout_story",
      displayText: "حين تخاف من قول لا تبدأ بالتنازل عن كرامتك يوميا",
      spokenText: "حين تخاف من قول لا تبدأ بالتنازل عن كرامتك يوميا",
      emotion: "tension",
      visual_mode: "broll_video",
      video_url: "assets/test/door_closing.mp4",
      station_label: "المحطة 3: الأثر",
    },
    {
      id: "Scene05",
      archetype: "author-quote",
      template: "document_highlighter",
      displayText: "التنازل المتكرر يتحول مع الوقت إلى عادة صعبة الكسر",
      spokenText: "التنازل المتكرر يتحول مع الوقت إلى عادة صعبة الكسر",
      quoteText: "التنازل المتكرر يتحول مع الوقت إلى عادة صعبة الكسر",
      emotion: "tension",
      cutout_url: "assets/test/rope_cutout.png",
      station_label: "المحطة 3: الأثر",
    },
    {
      id: "Scene06",
      archetype: "SplitPhilosophyScene",
      template: "comparison",
      displayText: "فرق واضح بين لطف واع وحدود ضعيفة تستنزف طاقتك",
      spokenText: "فرق واضح بين لطف واع وحدود ضعيفة تستنزف طاقتك",
      emotion: "revelation",
      stamp_text: "فخ",
      station_label: "المحطة 4: الفرق",
      comparisonData: {
        sideALabel: "لطف بلا حدود",
        sideAText: "استنزاف دائم",
        positiveSide: "B",
        sideBLabel: "لطف بحزم",
        sideBText: "احترام متبادل",
      },
    },
    {
      id: "Scene07",
      archetype: "peak_quote",
      template: "peak_quote",
      displayText: "الاحترام يبدأ حين يعرف الآخر أين تتوقف حدودك بالضبط.",
      spokenText: "الاحترام يبدأ حين يعرف الآخر أين تتوقف حدودك بالضبط.",
      quoteText: "الاحترام يبدأ حين يعرف الآخر أين تتوقف حدودك بالضبط.",
      emotion: "tension",
      cutout_url: "assets/test/barrier_cutout.png",
      station_label: "المحطة 5: القرار",
    },
    {
      id: "Scene08",
      archetype: "peak_quote",
      template: "peak_quote",
      displayText: "فهل طيبتك تحميك فعلا أم تفتح باب الاستغلال؟",
      spokenText: "فهل طيبتك تحميك فعلا أم تفتح باب الاستغلال؟",
      quoteText: "فهل طيبتك تحميك فعلا أم تفتح باب الاستغلال؟",
      emotion: "takeaway",
      cutout_url: "assets/test/shield_cutout.png",
      station_label: "المحطة 5: القرار",
    },
  ];
  const timings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 8 },
      { sceneId: "Scene02", startFrame: 120, endFrame: 210, durationFrames: 90, startMs: 4000, endMs: 7000, wordCount: 9 },
      { sceneId: "Scene03", startFrame: 210, endFrame: 300, durationFrames: 90, startMs: 7000, endMs: 10000, wordCount: 9 },
      { sceneId: "Scene04", startFrame: 300, endFrame: 465, durationFrames: 165, startMs: 10000, endMs: 15500, wordCount: 10 },
      { sceneId: "Scene05", startFrame: 465, endFrame: 600, durationFrames: 135, startMs: 15500, endMs: 20000, wordCount: 9 },
      { sceneId: "Scene06", startFrame: 600, endFrame: 750, durationFrames: 150, startMs: 20000, endMs: 25000, wordCount: 9 },
      { sceneId: "Scene07", startFrame: 750, endFrame: 930, durationFrames: 180, startMs: 25000, endMs: 31000, wordCount: 9 },
      { sceneId: "Scene08", startFrame: 930, endFrame: 1050, durationFrames: 120, startMs: 31000, endMs: 35000, wordCount: 8 },
    ],
  };
  return { scenes, timings, fps, durationInFrames };
}

test("35s multi-scene Short: contiguous frame coverage from 0 to durationInFrames with ZERO blank stages", async () => {
  const engine = await loadEngine();
  const { scenes, timings, fps, durationInFrames } = build35sBoundariesFixture(30);
  const timeline = engine.buildCollageBeatTimeline(scenes, timings, fps, durationInFrames, { isVertical: true });

  assert.ok(timeline.length >= 8, `Expected >= 8 beats across 35s, got ${timeline.length}`);
  assert.equal(timeline[0].startFrame, 0, "First slice must start at frame 0");
  assert.equal(timeline[timeline.length - 1].endFrame, durationInFrames, "Last slice must end at durationInFrames");

  for (let i = 0; i < timeline.length - 1; i += 1) {
    assert.equal(
      timeline[i].endFrame,
      timeline[i + 1].startFrame,
      `Gap/overlap between ${timeline[i].id} (end=${timeline[i].endFrame}) and ${timeline[i + 1].id} (start=${timeline[i + 1].startFrame})`,
    );
    assert.ok(timeline[i].durationFrames >= 1, `Slice ${timeline[i].id} has invalid duration`);
  }

  // Verify EVERY SINGLE frame [0, 1050) belongs to exactly 1 slice
  for (let f = 0; f < durationInFrames; f += 1) {
    const matches = timeline.filter((sl) => f >= sl.startFrame && f < sl.endFrame);
    assert.equal(matches.length, 1, `Frame ${f} matched ${matches.length} slices instead of exactly 1`);
  }

  // Render final second of the B-roll beat (11s-15s) and closing question beat (31s-35s) and confirm non-empty visuals
  const brollSlice = timeline.find((sl) => sl.stageKind === "broll_video");
  assert.ok(brollSlice, "Expected a broll_video slice in the 35s fixture");
  const brollSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"),
    "utf8",
  );
  assert.ok(brollSrc.includes("<Loop") && brollSrc.includes("durationInFrames={loopFrames}"), "BrollCollageStage OffthreadVideo must loop seamlessly via Remotion <Loop>");
  assert.equal(brollSrc.includes("endAt={effectiveEndAt}"), false, "BrollCollageStage must NOT cut off early via endAt");

  // Render final second of the B-roll beat (with fallback visual for SSR, avoiding OffthreadVideo SharedAudioContext requirement)
  const brollEndHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: { ...brollSlice, videoUrl: null, mediaUrl: "assets/test/door_closing.jpg" },
      beatGlobalIndex: 3,
      sceneWords: [],
      fps,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: brollSlice.durationFrames - 2 },
  );
  assert.ok(brollEndHtml.includes('data-component="BrollCollageStage"'));
  // Even with zero video AND zero fallback image, BrollCollageStage renders a non-blank visual backdrop
  const brollNoMediaHtml = renderWithRemotionContext(
    React.createElement(engine.BrollCollageStage, {
      videoUrl: null,
      fallbackMediaUrl: null,
      durationFrames: brollSlice.durationFrames,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: brollSlice.durationFrames - 1 },
  );
  assert.ok(brollNoMediaHtml.includes('data-layer="broll-visual-backdrop"'));

  // Even when a CutoutPropStage receives zero assets and no label, it must NEVER render blank null or أثر box!
  const fallbackCutoutHtml = renderWithRemotionContext(
    React.createElement(engine.CutoutPropStage, {
      cutoutUrl: null,
      fallbackMediaUrl: null,
      propLabel: null,
      durationFrames: 90,
      isPowerHook: true,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: 85 },
  );
  assert.ok(fallbackCutoutHtml.includes('data-layer="cutout-metaphor-backdrop"'));
  assert.equal(fallbackCutoutHtml.includes("أَثَر"), false);
  assert.equal(fallbackCutoutHtml.includes('data-fallback-plate="typographic"'), false);
});

test("35s multi-scene Short: ArchivalDocStage <= 1, never back-to-back, never closing question, no duplicate pills/stamps", async () => {
  const engine = await loadEngine();
  const { scenes, timings, fps, durationInFrames } = build35sBoundariesFixture(30);
  const timeline = engine.buildCollageBeatTimeline(scenes, timings, fps, durationInFrames, { isVertical: true });

  const docSlices = timeline.filter((sl) => sl.stageKind === "archival_doc");
  assert.ok(docSlices.length <= 1, `Expected <= 1 ArchivalDocStage per Short, got ${docSlices.length}`);
  assert.notEqual(
    timeline[timeline.length - 1].stageKind,
    "archival_doc",
    "Closing question beat MUST NOT use ArchivalDocStage",
  );
  assert.equal(timeline[timeline.length - 1].isClosingQuestion, true);
  assert.ok(
    timeline[timeline.length - 1].cutoutUrl || timeline[timeline.length - 1].mediaUrl || timeline[timeline.length - 1].videoUrl || timeline[timeline.length - 1].fallbackAssetUrl,
    "Closing question beat must keep a real visual asset (ArchivalDocStage must not consume unused assets)",
  );
  for (let i = 1; i < timeline.length; i += 1) {
    assert.ok(
      !(timeline[i - 1].stageKind === "archival_doc" && timeline[i].stageKind === "archival_doc"),
      "ArchivalDocStage must never render back-to-back",
    );
  }

  // Meta-filler stamp `ملف 64` strictly rejected
  const s2 = timeline.find((sl) => sl.scene.id === "Scene02");
  assert.equal(s2?.stampText, null, "Meta-filler stamp ملف 64 must be stripped");

  // ArchivalDocStage renders ZERO duplicate المحطة pill and ZERO "سجل التحقيق" footer
  const docHtml = renderWithRemotionContext(
    React.createElement(engine.ArchivalDocStage, {
      docTitle: "ملف أثر",
      excerpt: "من لا يضع حدودا واضحة يخسر احترامه في العلاقات",
      highlightWords: ["حدودا", "في", "احترامه"],
      sourceStamp: "المحطة 2: الدليل",
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: 40 },
  );
  assert.equal(docHtml.includes("المحطة 2"), false, "Duplicate المحطة badge inside ArchivalDocStage must be deleted");
  assert.equal(docHtml.includes("سجل التحقيق"), false, "Robotic سجل التحقيق footer must be deleted");

  // Comparison beat routes to full-screen SplitWipeCompareStage on Shorts (legacy WordSyncedDataHUD killed!) & renders ZERO StampOverlay
  const compSlice = timeline.find((sl) => sl.scene.id === "Scene06");
  assert.equal(compSlice?.stageKind, "split_wipe");
  const compHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: compSlice,
      beatGlobalIndex: 5,
      sceneWords: [],
      fps,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: 45 },
  );
  assert.ok(compHtml.includes('data-component="SplitWipeCompareStage"'));
  assert.equal(compHtml.includes('data-component="StampOverlay"'), false, "Comparison beat must not duplicate فخ StampOverlay");
});

test("Stop-word في is NEVER highlighted, stripFinalCaseEndings removes ALL tanween/final vowels, SFX cooldown >= 4.5s", async () => {
  const engine = await loadEngine();
  const audio = await loadAudio();
  const voice = await loadVoice();

  // 1) Stop-word `في` (and `من`, `عن`, `على`, `إلى`, `أن`, `أو`) NEVER highlighted in KineticArabicCallout
  const calloutHtml = renderWithRemotionContext(
    React.createElement(engine.KineticArabicCallout, {
      displayText: "طيبتك في العلاقات خطأ",
      sceneWords: [
        { word: "طيبتك", sceneId: "S1", startMs: 0, endMs: 400, startFrame: 0, endFrame: 12 },
        { word: "في", sceneId: "S1", startMs: 450, endMs: 850, startFrame: 13, endFrame: 25 },
        { word: "العلاقات", sceneId: "S1", startMs: 900, endMs: 1350, startFrame: 27, endFrame: 40 },
        { word: "خطأ", sceneId: "S1", startMs: 1400, endMs: 1850, startFrame: 42, endFrame: 55 },
      ],
      sceneStartFrame: 0,
      sceneDurationFrames: 90,
      highlightWords: ["في", "العلاقات"],
      accent: "crimson",
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  // Assert `في` span has data-highlight-word="false" and NO gold color #D4AF37
  const fiMatch = calloutHtml.match(/<span[^>]*data-highlight-word="([^"]+)"[^>]*style="([^"]*)"[^>]*>.*?<span[^>]*>في<\/span>/);
  assert.ok(fiMatch, "Expected span for stop-word في");
  assert.equal(fiMatch[1], "false", "Stop-word في must NEVER have data-highlight-word=true");
  assert.equal(fiMatch[2].toUpperCase().includes("#D4AF37"), false, "Stop-word في must NEVER receive gold highlight color");
  assert.equal(fiMatch[2].includes("1.04"), false, "Stop-word في must NEVER pop-scale");

  // 2) Node stripFinalCaseEndings removes ALL tanween & final-letter harakat while preserving shadda & internal vowels
  assert.equal(
    voice.stripFinalCaseEndings("تقدم ثغرةً مجانيةً وخسارةً فادحةً"),
    "تقدم ثغرة مجانية وخسارة فادحة",
  );
  assert.equal(
    voice.stripFinalCaseEndings("مستعدٌّ لقطعِ العلاقاتِ بحجةِ الظروفِ"),
    "مستعدّ لقطع العلاقات بحجة الظروف",
  );
  assert.equal(voice.stripFinalCaseEndings("يُشطَبُ السِّعرُ"), "يُشطَب السِّعر");

  // 3) SFX cooldown >= 4.5s across impact/stamp/ping hits in a full 35s multi-scene Short and -6dB transition SFX gain
  const { scenes, timings, fps } = build35sBoundariesFixture(30);
  assert.ok(audio.MIN_SFX_COOLDOWN_SEC >= 4.5);
  assert.ok(audio.FOLEY_VOLUMES.whoosh <= 0.045, `Expected -6dB attenuated whoosh, got ${audio.FOLEY_VOLUMES.whoosh}`);
  assert.ok(audio.FOLEY_VOLUMES.ping <= 0.05, `Expected -6dB attenuated ping, got ${audio.FOLEY_VOLUMES.ping}`);
  const cues = audio.collectMotionBeatFoleyCues({ scenes, timings, fps });
  const impactCues = cues
    .filter((c) => ["sfx_sub_hit", "sub_impact", "sfx_stamp", "stamp_slam", "ping", "chime-gold", "bass-boom"].includes(c.cue))
    .sort((a, b) => a.from - b.from);
  assert.ok(impactCues.length >= 2, "Expected at least 2 spaced impact/stamp/ping cues in 35s Short");
  for (let i = 1; i < impactCues.length; i += 1) {
    const gapSec = (impactCues[i].from - impactCues[i - 1].from) / fps;
    assert.ok(
      gapSec >= 4.5,
      `SFX cooldown violated between ${impactCues[i - 1].key} (${impactCues[i - 1].from}) and ${impactCues[i].key} (${impactCues[i].from}): ${gapSec.toFixed(2)}s < 4.5s`,
    );
  }
});

test("Multi-scene Short with split beats and closing question: 100% visual beats receive real media (zero red icon fallback) & TTS sukun directive", async () => {
  const engine = await loadEngine();
  const voice = await loadVoice();

  const fps = 30;
  const durationInFrames = 32 * fps; // 960 frames
  const scenes = [
    {
      id: "Scene01",
      archetype: "hook-card",
      template: "hook",
      displayText: "طيبتك الزائدة تفتح باب الاستغلال بصمت",
      spokenText: "طيبتك الزائدة تفتح باب الاستغلال بصمت",
      emotion: "hook",
      visual_mode: "cutout_prop",
      cutout_url: "assets/test/s1_hand_cutout.png",
      media_url: "assets/test/s1_hand_raw.png",
      station_label: "المحطة 1: الفخ",
    },
    {
      id: "Scene02",
      archetype: "RealityTensionScene",
      template: "cutout_story",
      displayText: "في البداية يبدو التنازل لطيفا لكنه يتراكم سريعا كل يوم",
      spokenText: "في البداية يبدو التنازل لطيفا لكنه يتراكم سريعا كل يوم",
      emotion: "tension",
      // Deliberately NO asset on Scene02 (reproduces 00:04-00:06 red target glitch!)
      station_label: "المحطة 1: الفخ",
    },
    {
      id: "Scene03",
      archetype: "author-quote",
      template: "peak_quote",
      displayText: "الاحترام يبدأ حين يعرف الآخر حدودك بالضبط. فهل تحمي مساحتك اليوم؟",
      spokenText: "الاحترام يبدأ حين يعرف الآخر حدودك بالضبط. فهل تحمي مساحتك اليوم؟",
      quoteText: "الاحترام يبدأ حين يعرف الآخر حدودك بالضبط",
      emotion: "tension",
      // Long 7s closing quote+question splits into archival_doc + -tail closing question beat (reproduces 00:31-00:32 red `!` glitch!)
      cutout_url: "assets/test/s3_door_cutout.png",
      media_url: "assets/test/s3_door_raw.png",
      bg_blur_url: "assets/test/s3_door_blur.jpg",
      station_label: "المحطة 2: الحسم",
    },
  ];
  const timings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 120, durationFrames: 120, startMs: 0, endMs: 4000, wordCount: 6 },
      { sceneId: "Scene02", startFrame: 120, endFrame: 300, durationFrames: 180, startMs: 4000, endMs: 10000, wordCount: 10 },
      { sceneId: "Scene03", startFrame: 300, endFrame: 960, durationFrames: 660, startMs: 10000, endMs: 32000, wordCount: 12 },
    ],
  };

  const timeline = engine.buildCollageBeatTimeline(scenes, timings, fps, durationInFrames, { isVertical: true });
  const visualSlices = timeline.filter((sl) => sl.stageKind !== "archival_doc" && sl.stageKind !== "checklist_beat");
  assert.ok(visualSlices.length >= 3, `Expected >= 3 visual slices, got ${visualSlices.length}`);

  // FIX 5: Strict zero cross-scene asset duplication on Shorts — Scene02 (intentionally given NO asset)
  // MUST NOT borrow Scene01/Scene03's image! Every scene that owns a real asset renders full-bleed cleanly.
  const ownedVisualSlices = visualSlices.filter((sl) => sl.scene.id !== "Scene02");
  for (let i = 0; i < ownedVisualSlices.length; i += 1) {
    const sl = ownedVisualSlices[i];
    const hasAnyRealAsset = Boolean(sl.cutoutUrl || sl.mediaUrl || sl.videoUrl || sl.fallbackAssetUrl);
    assert.equal(hasAnyRealAsset, true, `Visual slice ${sl.id} (${sl.stageKind}) lacked real media!`);

    if (sl.stageKind === "cutout_prop") {
      const html = renderWithRemotionContext(
        React.createElement(engine.CollageBeatRenderer, {
          slice: sl,
          beatGlobalIndex: i,
          sceneWords: [],
          fps,
        }),
        { width: 1080, height: 1920, fps, durationInFrames, frame: Math.min(20, sl.durationFrames - 1) },
      );
      assert.equal(
        html.includes('data-layer="cutout-metaphor-backdrop"'),
        false,
        `Red icon fallback cutout-metaphor-backdrop triggered on visual slice ${sl.id}!`,
      );
      assert.ok(
        html.includes('data-has-visible-asset="true"'),
        `Expected real visible asset on ${sl.id}`,
      );
    }
  }
  const s2Slices = visualSlices.filter((sl) => sl.scene.id === "Scene02");
  assert.ok(
    s2Slices.every((sl) => !sl.mediaUrl && !sl.fallbackAssetUrl),
    "Scene02 with no asset must NOT duplicate Scene01/Scene03 images on a Short",
  );

  // Closing question slice specifically has real media and NEVER renders red `!` icon
  const closingSlice = timeline[timeline.length - 1];
  assert.equal(closingSlice.isClosingQuestion, true);
  assert.ok(closingSlice.cutoutUrl || closingSlice.mediaUrl || closingSlice.videoUrl || closingSlice.fallbackAssetUrl);

  // Verify TTS natural contemporary Arabic i'rab sentence in generate-voice.mjs
  const expectedTtsClause =
    "Read in natural contemporary Arabic YouTube narration: soften and drop classical case endings (i'rab) and unnecessary tanween at natural pauses using light sukun, never sounding like a classical grammar textbook.";
  assert.ok(voice.GEMINI_LOCKED_STYLE_DIRECTIVE.includes(expectedTtsClause));
});
