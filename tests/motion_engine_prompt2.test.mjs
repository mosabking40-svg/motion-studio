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
        const parentPath = fileURLToPath(context.parentURL);
        const basePath = path.resolve(path.dirname(parentPath), specifier);
        if (/\.(css|scss|sass|less|png|jpg|jpeg|webp|svg|woff2?)$/i.test(basePath)) {
          return {
            shortCircuit: true,
            url: `data:text/javascript,export default ${JSON.stringify(specifier)};`,
          };
        }
        const candidates = [
          basePath,
          `${basePath}.tsx`,
          `${basePath}.ts`,
          `${basePath}.jsx`,
          `${basePath}.js`,
          path.join(basePath, "index.tsx"),
          path.join(basePath, "index.ts"),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return { shortCircuit: true, url: pathToFileURL(candidate).href };
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, "utf8");
        const transpiled = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
        });
        return { shortCircuit: true, format: "module", source: transpiled.outputText };
      }
      return nextLoad(url, context);
    },
  });
}

function renderWithRemotionContext(
  element,
  { width = 1920, height = 1080, fps = 60, durationInFrames = 300, frame = 40 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "RemotionContextProvider required for SSR verification");

  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "motion-p2-test",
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
      frame: { "motion-p2-test": frame },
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
      frameRef: { current: { "motion-p2-test": frame } },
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

function assertCleanMarkup(html, label) {
  assert.equal(typeof html, "string", `${label}: output must be string`);
  assert.ok(html.length > 80, `${label}: output too short (${html.length})`);
  assert.ok(
    !/>\s*NaN\s*</i.test(html) && !/\bNaN(?:px|%|deg|em|rem)?[;,"'\s]/i.test(html),
    `${label}: NaN leak detected`,
  );
  assert.ok(
    !/>\s*undefined\s*</i.test(html) && !/undefinedpx/i.test(html),
    `${label}: undefined leak detected`,
  );
}

ensureTsxHooks();

test("Prompt 2: All 8 motion primitives + SplitContrast + KineticQuote render cleanly in 16:9 and 9:16", async () => {
  const mod = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);

  const cases = [
    {
      name: "CrashCurve",
      el: React.createElement(mod.CrashCurve, {
        title: "انهيار فقاعة التوليب",
        accentLabel: "ذروة 1637 #26",
        unit: "فلورين",
        triggerFrame: 24,
        durationFrames: 180,
        points: [
          { label: "1634", value: 180 },
          { label: "1636", value: 5200 },
          { label: "1637", value: 260 },
        ],
      }),
    },
    {
      name: "DivergenceChart",
      el: React.createElement(mod.DivergenceChart, {
        title: "الانفصال بين القيمة والسعر",
        labelA: "القيمة الفعلية",
        labelB: "السعر المتضخم",
        gapLabel: "فجوة الانفصال",
        seriesA: [
          { label: "1634", value: 18 },
          { label: "1635", value: 21 },
          { label: "1636", value: 23 },
          { label: "1637", value: 25 },
        ],
        seriesB: [
          { label: "1634", value: 20 },
          { label: "1635", value: 42 },
          { label: "1636", value: 78 },
          { label: "1637", value: 120 },
        ],
        triggerFrame: 20,
        durationFrames: 180,
      }),
    },
    {
      name: "AnimatedScale",
      el: React.createElement(mod.AnimatedScale, {
        year: "1634",
        leftSide: { label: "منزل في أمستردام", weight: 30, icon: "house", polarity: "positive" },
        rightSide: { label: "بصلة توليب نادرة", weight: 90, icon: "tulip", polarity: "negative" },
        triggerFrame: 12,
      }),
    },
    {
      name: "FlowArrows",
      el: React.createElement(mod.FlowArrows, {
        title: "مسار الفقاعة",
        nodes: ["عقود ورقية", "ديون متبادلة", "ذعر جماعي"],
        bidirectional: true,
        triggerFrame: 8,
      }),
    },
    {
      name: "FlyingDocuments",
      el: React.createElement(mod.FlyingDocuments, {
        stampLabel: "باطل",
        stampTone: "red",
        triggerFrame: 20,
        documents: [{ title: "عقد آجل #26", year: "1637", excerpt: "بصلة توليب مقابل منزل" }],
      }),
    },
    {
      name: "KineticCounter",
      el: React.createElement(mod.KineticCounter, {
        fromValue: 0,
        toValue: 1000000,
        displayOverride: "1/1,000,000",
        label: "احتمال نادر",
        unit: "قيمة السوق $1.3B",
        triggerFrame: 0,
        durationFrames: 120,
      }),
    },
    {
      name: "MarkerHighlight",
      el: React.createElement(mod.MarkerHighlight, {
        sourceLabel: "أرشيف هارلم",
        year: "1637",
        excerpt: "لم تنهار الثروة بسبب زهرة بل بسبب الرهان على مشتري الغد",
        highlightWords: ["مشتري", "الغد"],
        markerColor: "gold",
        triggerFrame: 14,
      }),
    },
    {
      name: "FocusCallout",
      el: React.createElement(mod.FocusCallout, {
        label: "نقطة التحول",
        note: "توقف المزايدة في مزاد هارلم 1637",
        targetCoords: { x: 58, y: 42 },
        ringTone: "red",
        triggerFrame: 10,
      }),
    },
    {
      name: "SplitContrast",
      el: React.createElement(mod.SplitContrast, {
        title: "الوهم مقابل الواقع",
        items: [
          { label: "✕ وهم المضاربة", text: "الثروة تتضاعف بلا قيمة", polarity: "negative" },
          { label: "✓ الحقيقة الاقتصادية", text: "السعر يعود للقيمة", polarity: "positive" },
        ],
        triggerFrame: 12,
      }),
    },
    {
      name: "KineticQuote",
      el: React.createElement(mod.KineticQuote, {
        quoteText: "الأسواق لا تكافئ الأذكى، بل من يغادر قبل الصمت.",
        accentWord: "الصمت",
        attribution: "أثر",
        triggerFrame: 0,
        durationFrames: 150,
      }),
    },
  ];

  for (const vp of [
    { label: "16:9", width: 1920, height: 1080 },
    { label: "9:16", width: 1080, height: 1920 },
  ]) {
    for (const c of cases) {
      const html = renderWithRemotionContext(c.el, {
        width: vp.width,
        height: vp.height,
        fps: 60,
        durationInFrames: 180,
        frame: 65,
      });
      assertCleanMarkup(html, `${c.name}@${vp.label}`);
      assert.ok(html.includes(`data-component="${c.name}"`), `Missing marker for ${c.name}@${vp.label}`);
      assert.ok(html.includes('dir="rtl"'), `Missing RTL dir on ${c.name}@${vp.label}`);

      if (c.name === "SplitContrast") {
        assert.ok(html.includes('data-contrast-polarity="negative"'));
        assert.ok(html.includes('data-contrast-polarity="positive"'));
        assert.ok(!html.includes("✕"), "SplitContrast must strip raw duplicate ✕ text symbols");
        assert.ok(!html.includes("✓"), "SplitContrast must strip raw duplicate ✓ text symbols");
      }
      if (c.name === "CrashCurve" || c.name === "FlyingDocuments" || c.name === "KineticCounter") {
        assert.ok(html.includes("unicode-bidi:isolate"), `${c.name} must isolate bidi numbers/IDs`);
      }
    }
  }
});

test("Prompt 2: Tulip Mania 1634/1637 regression, SilenceToReveal, LivingCanvas zero static frames, Watermark & Bidi", async () => {
  const mod = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);

  // 1. LivingCanvas + CameraRig continuously evolve across 0s, 1s, 2s
  const livingFrames = [0, 60, 120].map((f) =>
    renderWithRemotionContext(
      React.createElement(
        mod.CameraRig,
        { durationFrames: 240, seedKey: "life-check", shockFrames: [60] },
        React.createElement(mod.LivingCanvas, { mood: "gold", durationFrames: 240, seedKey: "life-check" }),
      ),
      { width: 1920, height: 1080, fps: 60, durationInFrames: 240, frame: f },
    ),
  );
  assert.notEqual(livingFrames[0], livingFrames[1], "Canvas must NOT stay static between 0s and 1s");
  assert.notEqual(livingFrames[1], livingFrames[2], "Canvas must NOT stay static between 1s and 2s");

  // 2. SilenceToRevealIntro exact phase switch at music_drop_sec (2.4s = frame 144 @ 60fps)
  const preDrop = renderWithRemotionContext(
    React.createElement(mod.SilenceToRevealIntro, {
      displayText: "في 1634 باع تاجر منزله لبصلة. ثم انهار السوق.",
      musicDropSec: 2.4,
      shockWords: ["انهار"],
    }),
    { width: 1920, height: 1080, fps: 60, durationInFrames: 300, frame: 60 },
  );
  const postDrop = renderWithRemotionContext(
    React.createElement(mod.SilenceToRevealIntro, {
      displayText: "في 1634 باع تاجر منزله لبصلة. ثم انهار السوق.",
      musicDropSec: 2.4,
      shockWords: ["انهار"],
    }),
    { width: 1920, height: 1080, fps: 60, durationInFrames: 300, frame: 150 },
  );
  assert.ok(preDrop.includes('data-phase="silence_intro"'));
  assert.ok(postDrop.includes('data-phase="revealed"'));
  assert.ok(postDrop.includes('data-layer="music-drop-bloom"'));

  // 3. Center-Safe Watermark placement
  const wm16 = renderWithRemotionContext(React.createElement(mod.AtharWatermark, { text: "أثر" }), {
    width: 1920,
    height: 1080,
    fps: 60,
    durationInFrames: 120,
    frame: 10,
  });
  const wm9 = renderWithRemotionContext(React.createElement(mod.AtharWatermark, { text: "أثر" }), {
    width: 1080,
    height: 1920,
    fps: 60,
    durationInFrames: 120,
    frame: 10,
  });
  assert.ok(wm16.includes('data-placement="center-36pct"'));
  assert.ok(wm9.includes('data-placement="top-safe"'));
  assert.ok(wm16.includes("أثر"));

  // 4. Bidi isolation keeps #26, $1.3B, 1/1,000,000 intact as LTR runs
  const runs = mod.tokenizeMotionBidi("الملف #26 بقيمة $1.3B واحتمال 1/1,000,000 عام 1634");
  const ltrTexts = runs.filter((r) => r.isLtr).map((r) => r.text);
  assert.ok(ltrTexts.includes("#26"), `Expected #26 isolated, got ${JSON.stringify(ltrTexts)}`);
  assert.ok(ltrTexts.includes("$1.3B"), `Expected $1.3B isolated, got ${JSON.stringify(ltrTexts)}`);
  assert.ok(ltrTexts.includes("1/1,000,000"), `Expected 1/1,000,000 isolated, got ${JSON.stringify(ltrTexts)}`);
  assert.ok(ltrTexts.includes("1634"), `Expected 1634 isolated, got ${JSON.stringify(ltrTexts)}`);

  // 5. Tulip Mania fixture MotionBeatStage switches beat precisely on trigger_sec (0.3s -> 5.2s)
  const sc1 = mod.TULIP_MANIA_FIXTURE_MANIFEST.scenes[0];
  const stageEarly = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: sc1.motion_beats,
      sceneStartSec: 0,
      sceneDurationFrames: 600,
      displayText: "في 1634 باع تاجر منزله ثم انهار 1637",
      clipSafe: true,
    }),
    { width: 1920, height: 1080, fps: 60, durationInFrames: 600, frame: 45 },
  );
  const stageCrash = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: sc1.motion_beats,
      sceneStartSec: 0,
      sceneDurationFrames: 600,
      displayText: "في 1634 باع تاجر منزله ثم انهار 1637",
      clipSafe: true,
    }),
    { width: 1920, height: 1080, fps: 60, durationInFrames: 600, frame: 330 },
  );
  assert.ok(stageEarly.includes('data-component="KineticCounter"'));
  assert.ok(stageCrash.includes('data-component="CrashCurve"'));
});

test("Prompt 2: Guardrails — zero banned placeholders, zero taped boxes, zero Math.random/CSS transitions, esbuild clean", async () => {
  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx|js|jsx|json)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  const srcFiles = walk(path.join(REPO_ROOT, "src"));
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, "utf8");
    for (const banned of ["تصاعد الرهان", "السبب الخفي", "نقطة اللاعودة"]) {
      assert.equal(content.includes(banned), false, `Banned placeholder "${banned}" found in ${file}`);
    }
  }

  // Verify src/motion/* has zero Math.random() and zero CSS transition/animation properties
  const motionFiles = walk(path.join(REPO_ROOT, "src/motion"));
  const randToken = ["Math", "random"].join(".");
  for (const file of motionFiles) {
    const content = fs.readFileSync(file, "utf8");
    assert.equal(content.includes(randToken), false, `Forbidden ${randToken} in ${file}`);
    assert.equal(/\btransition\s*:/.test(content), false, `Forbidden CSS transition in ${file}`);
    assert.equal(/\banimation\s*:/.test(content), false, `Forbidden CSS animation in ${file}`);
  }

  // Verify Root.tsx registers AtharMotionShowcase16x9 and AtharMotionShowcase9x16
  const rootSrc = fs.readFileSync(path.join(REPO_ROOT, "src/Root.tsx"), "utf8");
  assert.match(rootSrc, /id="AtharMotionShowcase16x9"/);
  assert.match(rootSrc, /id="AtharMotionShowcase9x16"/);

  // Verify UniversalVideo.tsx contains ZERO YouTube chrome ProgressWhisperBar & uses AtharWatermark + documentary captions
  const uvSrc = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx"), "utf8");
  assert.equal(uvSrc.includes("<ProgressWhisperBar"), false, "ProgressWhisperBar must be removed");
  assert.equal(uvSrc.includes("<YoutubeChaptersBar"), false, "YoutubeChaptersBar must never render");
  assert.ok(uvSrc.includes("<AtharWatermark"), "UniversalVideo must render center-safe AtharWatermark");
  assert.ok(uvSrc.includes('subtitleVariant="documentary"'), "UniversalVideo must enforce clean documentary subtitles");

  // Verify active scene templates have ZERO KraftPaperTape or TornParchmentLayer usages
  for (const rel of [
    "src/shared/collage/BehavioralSceneTemplates.tsx",
    "src/shared/collage/BookDocumentaryScenes.tsx",
    "src/shared/collage/SceneArchetypes.tsx",
    "src/shared/collage/YoutubeWidescreenScene.tsx",
  ]) {
    const txt = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.equal(txt.includes("<KraftPaperTape"), false, `Legacy <KraftPaperTape> still in ${rel}`);
    assert.equal(txt.includes("<TornParchmentLayer"), false, `Legacy <TornParchmentLayer> still in ${rel}`);
  }

  // Full esbuild bundle verification
  const bundle = await esbuild.build({
    entryPoints: [
      path.join(REPO_ROOT, "src/Root.tsx"),
      path.join(REPO_ROOT, "src/motion/index.ts"),
    ],
    outdir: path.join(REPO_ROOT, ".cache", "prompt2-esbuild-check"),
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    external: ["react", "react-dom", "react/*", "remotion", "@remotion/*"],
  });
  assert.equal(bundle.errors.length, 0);
  assert.equal(bundle.outputFiles.length, 2);
});

test("Video #1 defects regression: zero English prompt leaks, FlyingDocuments stamp margin, stop-word rejection & locked voice", async () => {
  const mod = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);
  const voiceMod = await import(pathToFileURL(path.join(REPO_ROOT, "scripts/generate-voice.mjs")).href);

  // 1. ZERO "dark chiaroscuro tension" anywhere in src/ AND ClassicalBroll suppresses leaked payload.mood
  const walkSrc = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkSrc(full));
      else if (/\.(ts|tsx|js|jsx|json)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walkSrc(path.join(REPO_ROOT, "src"))) {
    const txt = fs.readFileSync(file, "utf8");
    assert.equal(
      txt.toLowerCase().includes("dark chiaroscuro tension"),
      false,
      `Leaked "dark chiaroscuro tension" found in ${file}`,
    );
  }
  const brollHtml = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: [
        {
          beat_id: "b1",
          visual_mode: "classical_broll",
          trigger_word: "1634",
          visual_payload: {
            subject: "مزاد التوليب في هارلم",
            mood: "dark chiaroscuro tension",
            era: "dark chiaroscuro tension",
          },
        },
      ],
      sceneDurationFrames: 180,
      imageSrc: "https://upload.wikimedia.org/wikipedia/commons/test-tulip.jpg",
      displayText: "في عام 1634 بدأ جنون التوليب",
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 180, frame: 30 },
  );
  assert.equal(brollHtml.toLowerCase().includes("dark chiaroscuro tension"), false, "ClassicalBroll must suppress English mood/era hints");
  assert.ok(brollHtml.includes("مزاد التوليب"), "ClassicalBroll must still render Arabic subject");

  // 2. FlyingDocuments: stamp in dedicated top-left margin (top:14px;left:16px) & NEVER hardcodes باطل
  const docHtml = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: [
        {
          beat_id: "d1",
          visual_mode: "flying_documents",
          trigger_word: "عقد",
          visual_payload: {
            documents: [{ title: "عقد بيع آجل", year: "1637", excerpt: "ارتفع السعر بسرعة قياسية قبل سقوط المزاد تماما في هارلم" }],
          },
        },
      ],
      sceneDurationFrames: 180,
      displayText: "عقد بيع آجل",
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 180, frame: 60 },
  );
  assert.ok(docHtml.includes('data-stamp-position="top-left-margin"'));
  assert.ok(docHtml.includes("top:14px") && docHtml.includes("left:16px"), "Stamp must sit in top-left margin");
  assert.equal(docHtml.includes("باطل"), false, "FlyingDocuments must NOT hardcode باطل when stamp_label is omitted");
  assert.ok(docHtml.includes("وثيقة مرجعية"), "FlyingDocuments must use clean neutral default stamp label");

  // 3. Semantic stop-word rejection on AnimatedScale, CrashCurve, FlowArrows & FocusCallout
  const scaleHtml = renderWithRemotionContext(
    React.createElement(mod.AnimatedScale, {
      leftSide: { label: "المقارنة", weight: 40 },
      rightSide: { label: "لكن", weight: 80 },
      year: "1634",
      note: "dark chiaroscuro tension",
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 30 },
  );
  assert.equal(scaleHtml, "", "AnimatedScale must refuse invalid stop-word labels instead of inventing financial fallbacks");

  const crashHtml = renderWithRemotionContext(
    React.createElement(mod.CrashCurve, {
      title: "لكن",
      accentLabel: "في",
      points: [
        { label: "1634", value: 15 },
        { label: "1637", value: 100 },
        { label: "و", value: 5 },
      ],
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 60 },
  );
  assert.equal(crashHtml.includes(">لكن<"), false, "CrashCurve must reject stop-word title 'لكن'");
  assert.equal(crashHtml.includes("انهيار السعر"), false, "CrashCurve must NOT invent hardcoded market title");

  const flowHtml = renderWithRemotionContext(
    React.createElement(mod.FlowArrows, {
      title: "من",
      nodes: ["لكن الألعاب الوهمية لها", "ففي فبراير من عام"],
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 50 },
  );
  assert.equal(flowHtml, "", "FlowArrows must refuse invalid fragments instead of inventing tulip bubble stages");

  const calloutHtml = renderWithRemotionContext(
    React.createElement(mod.FocusCallout, {
      label: "وثلاثين",
      note: "العشرات",
      targetCoords: { x: 50, y: 40 },
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 45 },
  );
  assert.equal(calloutHtml.includes("وثلاثين"), false, "FocusCallout must reject stray number fragment 'وثلاثين'");
  assert.equal(calloutHtml.includes("العشرات"), false, "FocusCallout must reject stray fragment 'العشرات'");
  assert.ok(calloutHtml.includes("نقطة التحوّل"), "FocusCallout must fall back to concise semantic callout");

  // 4. generate-voice.mjs locks ONE immutable voiceName & batches into 1-2 continuous chunks
  const voiceSrc = fs.readFileSync(path.join(REPO_ROOT, "scripts/generate-voice.mjs"), "utf8");
  assert.equal(voiceSrc.includes("GEMINI_VOICE_FALLBACK_POOL"), false, "Voice fallback rotation pool must be removed");
  assert.equal(voiceMod.resolveLockedGeminiVoice("", {}), "Orus");
  assert.equal(voiceMod.resolveVoicePreferenceOrder("", {}, "").at(-1), "Charon");
  assert.equal(voiceMod.resolveLockedGeminiVoice("Orus", { gemini_tts_voice: "Charon" }), "Orus");

  const shortScenes = Array.from({ length: 5 }, (_, i) => ({ id: `S${i + 1}`, chapter_number: 1 }));
  const shortTts = shortScenes.map(() => "هذه جملة قصيرة من عشر كلمات فقط للتجربة الصوتية المستمرة.");
  assert.equal(voiceMod.buildVoiceChunks(shortTts, shortScenes).length, 1, "Short/medium scripts must use 1 single continuous TTS call");

  const longScenes = Array.from({ length: 16 }, (_, i) => ({
    id: `S${i + 1}`,
    chapter_number: Math.floor(i / 4) + 1,
    isChapterStart: i % 4 === 0,
  }));
  const longTts = longScenes.map(() => "كلمة ".repeat(50).trim()); // 800 words total
  const longChunks = voiceMod.buildVoiceChunks(longTts, longScenes);
  assert.equal(longChunks.length, 2, "650-900 word youtube_master scripts must synthesize in at most 2 continuous chunks");
  assert.equal(longChunks[0].indices.length + longChunks[1].indices.length, 16);
});

test("Autopilot psychology regression: clean Gemini TTS payload, zero financial fallbacks, zero 0-counters & zero dead gaps", async () => {
  const mod = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);
  const voiceMod = await import(pathToFileURL(path.join(REPO_ROOT, "scripts/generate-voice.mjs")).href);

  // 1. Gemini TTS payload NEVER includes Arabic voice instructions in `contents`
  const reqBody = voiceMod.buildGeminiTtsRequestBody(
    "اقرأ بصوت راوٍ وثائقي عربي عميق: يعالج دماغك 11 مليون إشارة في الثانية.",
    "Charon",
  );
  const sentText = reqBody.contents[0].parts[0].text;
  for (const leaked of ["اقرأ بصوت", "وثائقي عربي", "الميكروفون", "طبقة صوتية"]) {
    assert.equal(sentText.includes(leaked), false, `TTS contents leaked instruction: ${leaked}`);
  }
  assert.ok(sentText.includes("11 مليون إشارة"));
  assert.equal(reqBody.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Charon");
  assert.ok(
    voiceMod.GEMINI_LOCKED_STYLE_DIRECTIVE.includes("storyteller") &&
      !/[\u0600-\u06FF]/.test(voiceMod.GEMINI_LOCKED_STYLE_DIRECTIVE),
    "Style directive must be concise English storyteller guidance with zero Arabic text leak",
  );

  // 2. ZERO hardcoded financial/market fallback strings anywhere in src/motion/ or motion_choreography.py
  const forbidden = [
    "وهم السوق",
    "مضاربة بلا أصل ثابت",
    "انفجار الفقاعة",
    "انهيار الأسعار المفاجئ",
    "فجوة الوهم -57%",
    "8 وحدة",
  ];
  const filesToScan = [
    ...fs.readdirSync(path.join(REPO_ROOT, "src/motion"))
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => path.join(REPO_ROOT, "src/motion", f)),
    path.join(REPO_ROOT, "engine/editorial/motion_choreography.py"),
  ];
  for (const fp of filesToScan) {
    const content = fs.readFileSync(fp, "utf8");
    for (const bad of forbidden) {
      assert.equal(content.includes(bad), false, `Hardcoded fallback "${bad}" found in ${fp}`);
    }
  }

  // 3. KineticCounter refuses 0 and NaN; MotionBeatStage re-routes cleanly to KineticQuote
  const zeroCnt = renderWithRemotionContext(
    React.createElement(mod.KineticCounter, { toValue: 0, unit: "قرار" }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 90, frame: 30 },
  );
  const nanCnt = renderWithRemotionContext(
    React.createElement(mod.KineticCounter, { toValue: Number.NaN, unit: "قرار" }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 90, frame: 30 },
  );
  assert.equal(zeroCnt, "", "KineticCounter must refuse 0");
  assert.equal(nanCnt, "", "KineticCounter must refuse NaN");

  const routedStage = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: [
        {
          beat_id: "bad-cnt",
          visual_mode: "kinetic_counter",
          trigger_word: "93%",
          visual_payload: { to_value: 0, unit: "%" },
        },
      ],
      sceneDurationFrames: 180,
      displayText: "يتحكم اللاوعي في 93% من قراراتنا اليومية",
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 180, frame: 30 },
  );
  assert.equal(routedStage.includes('data-component="KineticCounter"'), false, "MotionBeatStage must NOT render 0-counter");
  assert.ok(routedStage.includes('data-component="KineticQuote"'), "MotionBeatStage must route invalid counter to KineticQuote");

  // 4. ClassicalBroll without media renders centered KineticQuote (no lonely floating bottom title)
  const noMediaBroll = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: [
        {
          beat_id: "nb1",
          visual_mode: "classical_broll",
          trigger_word: "اللاوعي",
          visual_payload: { subject: "اللاوعي يقود يومك بصمت", era: "أرشيف تاريخي" },
        },
      ],
      sceneDurationFrames: 150,
      displayText: "اللاوعي يقود يومك بصمت",
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 150, frame: 30 },
  );
  assert.ok(noMediaBroll.includes('data-component="KineticQuote"'));
  assert.equal(noMediaBroll.includes("أرشيف تاريخي"), false);

  // 5. Contiguous beat schedule has ZERO empty gaps across out-of-order multi-scene timeline
  const schedule = mod.buildContiguousBeatSchedule(
    [
      { beat_id: "b2", visual_mode: "marker_highlight", trigger_sec: 8.0, visual_payload: { excerpt: "جملة ثانية" } },
      { beat_id: "b1", visual_mode: "kinetic_quote", trigger_sec: 2.0, visual_payload: { quote_text: "جملة أولى" } },
      { beat_id: "b3", visual_mode: "focus_callout", trigger_sec: 4.5, visual_payload: { label: "فاصل الوعي" } },
    ],
    0,
    360,
    30,
  );
  assert.equal(schedule[0].startFrame, 0);
  assert.equal(schedule[schedule.length - 1].endFrame, 360);
  for (let i = 1; i < schedule.length; i += 1) {
    assert.equal(schedule[i].startFrame, schedule[i - 1].endFrame, "Schedule must have ZERO empty frame gaps");
    assert.ok(schedule[i].startFrame > schedule[i - 1].startFrame, "Schedule must stay monotonically sorted");
  }

  // 6. Headline formatting never truncates mid-question
  const hl = mod.formatCleanHeadline("السؤال الحقيقي الذي يجب أن تسأله لنفسك الليلة: هل أنت من يقود حياتك؟", 8, 64);
  assert.equal(hl.endsWith("هل أنت"), false, `Headline cut off mid-question: ${hl}`);
  assert.equal(hl.endsWith("الذي"), false);
  assert.ok(hl.split(/\s+/).length <= 8);

  // 7. AnimatedScale renders psychology icon glyphs cleanly without defaulting to house icon
  const psychScale = renderWithRemotionContext(
    React.createElement(mod.AnimatedScale, {
      leftSide: { label: "الاستجابة السريعة", weight: 80, polarity: "negative" },
      rightSide: { label: "التمهيل الواعي", weight: 35, polarity: "positive" },
    }),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 120, frame: 30 },
  );
  assert.ok(psychScale.includes("الاستجابة السريعة") && psychScale.includes("التمهيل الواعي"));
  assert.equal(psychScale.includes("M10 30 L32 12 L54 30"), false, "Must NOT render house icon on psychology scale");
});

test("Run #135 lighting & vertical void fix: LivingCanvas full-bleed cover/non-blackout scrim, 9:16 SilenceToReveal glow & MotionBeatStage hierarchy", async () => {
  const mod = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);

  // 1. LivingCanvas uses rich charcoal #12151B base (never #000/#0A0B0D) and clamps heavy scrimOpacity <= 0.52
  assert.equal(mod.ATHAR_MOTION_PALETTE.obsidian.toUpperCase(), "#12151B");
  const canvasHtml = renderWithRemotionContext(
    React.createElement(mod.LivingCanvas, {
      imageSrc: "https://upload.wikimedia.org/wikipedia/commons/test-art.jpg",
      scrimOpacity: 0.86, // caller attempting blackout veil must be clamped
      mood: "gold",
      durationFrames: 180,
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 30 },
  );
  assert.ok(canvasHtml.includes('data-scrim-opacity="0.52"'), "LivingCanvas must cap media scrim <= 0.52");
  assert.ok(canvasHtml.includes("object-fit:cover"), "LivingCanvas must render full-bleed objectFit: cover");
  assert.ok(canvasHtml.includes("width:100%") && canvasHtml.includes("height:100%"), "LivingCanvas media must span 100% width/height");
  assert.ok(canvasHtml.includes("position:absolute") && canvasHtml.includes("inset:0"), "LivingCanvas media must fill container with absolute inset:0");
  assert.equal(canvasHtml.toUpperCase().includes("#0A0B0D"), false, "LivingCanvas must not use dead #0A0B0D base");

  // 2. SilenceToRevealIntro in 9:16 has volumetric warm glow, 88-116px typography, and balanced non-blackout scrim
  const intro9x16 = renderWithRemotionContext(
    React.createElement(mod.SilenceToRevealIntro, {
      displayText: "في 1634 باع تاجر منزله ثم انهار السوق",
      musicDropSec: 2.8,
      shockWords: ["انهار"],
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 300, frame: 90 },
  );
  assert.ok(intro9x16.includes('data-layer="hook-volumetric-glow"'), "SilenceToRevealIntro must include warm volumetric glow");
  const scrimMatch = intro9x16.match(/data-scrim-opacity="([0-9.]+)"/);
  assert.ok(scrimMatch && Number(scrimMatch[1]) <= 0.52, `SilenceToRevealIntro scrim too dark: ${scrimMatch?.[1]}`);
  assert.ok(/font-size:(8[89]|9\d|10\d|11[0-6])px/.test(intro9x16), "9:16 hook typography must scale within 88-116px");

  // 3. MotionBeatStage in 9:16 applies tiered vertical hierarchy occupying ~54% center band with balanced scrim
  const stage9x16 = renderWithRemotionContext(
    React.createElement(mod.MotionBeatStage, {
      beats: [
        {
          beat_id: "vert-b1",
          visual_mode: "crash_curve",
          trigger_word: "انهار",
          visual_payload: {
            title: "انهيار السوق",
            year: "1637",
            points: [
              { label: "1634", value: 120 },
              { label: "1636", value: 4800 },
              { label: "1637", value: 240 },
            ],
          },
        },
      ],
      sceneDurationFrames: 240,
      imageSrc: "https://upload.wikimedia.org/wikipedia/commons/test-art.jpg",
      displayText: "انهيار السوق عام 1637",
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 240, frame: 100 },
  );
  assert.ok(stage9x16.includes('data-vertical-layout="tiered-9x16"'), "9:16 MotionBeatStage must use tiered vertical layout");
  assert.ok(stage9x16.includes('data-primitive-zone="vertical-center-54pct"'), "9:16 MotionBeatStage must define center 54% primitive zone");
  const stageScrim = stage9x16.match(/data-scrim-opacity="([0-9.]+)"/);
  assert.ok(stageScrim && Number(stageScrim[1]) <= 0.48, `MotionBeatStage scrim too dark: ${stageScrim?.[1]}`);
});
