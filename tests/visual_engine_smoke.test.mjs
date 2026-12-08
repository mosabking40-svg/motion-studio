import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
          path.join(basePath, "index.js"),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return {
              shortCircuit: true,
              url: pathToFileURL(candidate).href,
            };
          }
        }
      }

      if (specifier === "@/" || specifier.startsWith("@/")) {
        const sub = specifier.slice(2);
        const basePath = path.resolve(REPO_ROOT, "src", sub);
        const candidates = [
          basePath,
          `${basePath}.tsx`,
          `${basePath}.ts`,
          path.join(basePath, "index.tsx"),
          path.join(basePath, "index.ts"),
        ];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return {
              shortCircuit: true,
              url: pathToFileURL(candidate).href,
            };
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
        return {
          shortCircuit: true,
          format: "module",
          source: transpiled.outputText,
        };
      }
      return nextLoad(url, context);
    },
  });
}

function findWorkingPython() {
  const candidates = [];
  if (process.env.PYTHON) {
    candidates.push({ cmd: process.env.PYTHON, args: [] });
  }
  candidates.push({ cmd: "python3", args: [] });
  candidates.push({ cmd: "python", args: [] });
  if (process.platform === "win32") {
    candidates.push({ cmd: "py", args: ["-3"] });
    const appData = process.env.LOCALAPPDATA || "";
    const userProfile = process.env.USERPROFILE || "";
    const winHints = [
      path.join(
        userProfile,
        ".gemini",
        "antigravity",
        "brain",
        "465b2a17-4d15-4ca2-9e4c-744edb66f7ce",
        "scratch",
        "py311",
        "python.exe"
      ),
      path.join(REPO_ROOT, ".venv", "Scripts", "python.exe"),
      path.join(appData, "Programs", "Python", "Python311", "python.exe"),
      path.join(appData, "Programs", "Python", "Python312", "python.exe"),
    ];
    for (const p of winHints) {
      if (p && fs.existsSync(p)) {
        candidates.push({ cmd: p, args: [] });
      }
    }
  } else {
    const unixVenv = path.join(REPO_ROOT, ".venv", "bin", "python");
    if (fs.existsSync(unixVenv)) {
      candidates.push({ cmd: unixVenv, args: [] });
    }
  }

  for (const cand of candidates) {
    try {
      const probe = execFileSync(
        cand.cmd,
        [...cand.args, "-c", "import track_b.template_catalog; print('PY_OK')"],
        { cwd: REPO_ROOT, encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "pipe"] }
      );
      if (probe.trim().endsWith("PY_OK")) {
        return cand;
      }
    } catch {
      // Try next Python interpreter candidate
    }
  }
  throw new Error("Could not locate a Python >= 3.10 interpreter with track_b importable");
}

function renderWithRemotionContext(element, { width = 1920, height = 1080, fps = 30, durationInFrames = 150, frame = 18 } = {}) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "remotion.Internals.RemotionContextProvider must be available for SSR smoke checks");

  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "smoke",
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
      frame: { smoke: frame },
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
      frameRef: { current: { smoke: frame } },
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
    effectPreviewContext: null,
  };

  return renderToStaticMarkup(React.createElement(Provider, { contexts }, element));
}

function assertCleanRenderedMarkup(html, label) {
  assert.equal(typeof html, "string", `${label}: rendered output must be a string`);
  assert.ok(html.length > 50, `${label}: rendered output unexpectedly short (${html.length} chars)`);
  assert.ok(
    !/>\s*NaN\s*</i.test(html) &&
      !/\bNaN(?:px|%|deg|em|rem)?[;,"'\s]/i.test(html),
    `${label}: detected NaN leak in rendered DOM/SVG/CSS`
  );
  assert.ok(
    !/>\s*undefined\s*</i.test(html) && !/undefinedpx/i.test(html),
    `${label}: detected literal undefined leak in rendered markup`
  );
}

function buildRichSmokePayload(overrides = {}) {
  return {
    kicker: "CASE ARCHIVE 1974",
    headline: "Why Confident Minds Misjudge Odds Under Framing Pressure",
    subtext: "Stanford trials prove 3 in 10 observers anchor on the very first arbitrary clue.",
    emphasisKeyword: "Framing",
    editorialCallout: "EXHIBIT 04",
    statValue: "68%",
    statLabel: "Framing Bias Shift",
    statDelta: "+24%",
    items: [
      "Random initial anchor",
      "Social proof cascade",
      "Loss aversion asymmetry",
      "Delayed Bayesian revision",
    ],
    quote: "Nothing in life is as important as you think it is while you are thinking about it.",
    attribution: "Daniel Kahneman",
    comparison: {
      leftTitle: "Intuitive Judgment",
      leftItems: ["Immediate", "Narrative-driven", "Overconfident"],
      rightTitle: "Statistical Baseline",
      rightItems: ["Measured", "Sample-aware", "Calibrated"],
      badge: "VS",
    },
    steps: [
      "Introduce arbitrary anchor",
      "Ask immediate estimate",
      "Measure adjustment deficit",
      "Audit calibration gap",
    ],
    timeline: [
      { year: "1963", label: "Obedience Baseline", detail: "65% maximum compliance" },
      { year: "1974", label: "Heuristics Paper", detail: "Tversky & Kahneman" },
      { year: "2011", label: "Dual Process Synthesis", detail: "System 1 vs System 2" },
    ],
    series: [
      { label: "Baseline", value: 32 },
      { label: "Anchored", value: 68 },
      { label: "Framed", value: 79 },
      { label: "Verdict", value: 84 },
    ],
    radarAxes: [
      { label: "Salience", value: 88 },
      { label: "Credibility", value: 82 },
      { label: "Retention", value: 91 },
      { label: "Clarity", value: 85 },
      { label: "Tension", value: 74 },
    ],
    document: {
      title: "Judgment under Uncertainty: Heuristics and Biases",
      author: "Amos Tversky & Daniel Kahneman",
      year: "1974",
      publication: "Science, Vol. 185",
      excerpt: "In many situations, people make estimates by starting from an initial value that is adjusted to yield the final answer.",
      highlightWords: ["initial value", "adjusted"],
      citation: "Science 185(4157): 1124-1131",
    },
    subject: {
      name: "Daniel Kahneman",
      role: "Behavioral Psychologist",
      institution: "Princeton University",
      year: "2002",
      quote: "The illusion of validity persists even when statistical evidence fails.",
    },
    mapConfig: {
      fromLabel: "Stanford Lab",
      toLabel: "Princeton Archive",
      distanceLabel: "2,900 mi",
      subtitle: "Five decades of empirical replication",
    },
    isotypeRatio: "3 in 10",
    ...overrides,
  };
}

ensureTsxHooks();

test("Wave 4 Parity: 100% 1:1 template catalog equality between TS registry.ts and Python template_catalog.py (T001-T200)", async () => {
  const { TEMPLATE_REGISTRY, TEMPLATE_BY_ID, isValidTemplateId } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/registry.ts")).href
  );

  const py = findWorkingPython();
  const rawJson = execFileSync(
    py.cmd,
    [
      ...py.args,
      "-c",
      [
        "import json, dataclasses",
        "from track_b.template_catalog import TEMPLATE_CATALOG",
        "print(json.dumps({k: dataclasses.asdict(v) for k, v in TEMPLATE_CATALOG.items()}))",
      ].join("; "),
    ],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 15000 }
  );
  const pyCatalog = JSON.parse(rawJson);

  assert.equal(TEMPLATE_REGISTRY.length, 200, "TS TEMPLATE_REGISTRY must have 200 templates");
  assert.equal(Object.keys(TEMPLATE_BY_ID).length, 200, "TS TEMPLATE_BY_ID must have 200 keys");
  assert.equal(Object.keys(pyCatalog).length, 200, "Python TEMPLATE_CATALOG must have 200 keys");

  const expectedIds = Array.from({ length: 200 }, (_, i) => `T${String(i + 1).padStart(3, "0")}`);
  assert.deepEqual(Object.keys(TEMPLATE_BY_ID), expectedIds);
  assert.deepEqual(Object.keys(pyCatalog), expectedIds);

  for (const tid of expectedIds) {
    const tsTpl = TEMPLATE_BY_ID[tid];
    const pyTpl = pyCatalog[tid];
    assert.ok(tsTpl, `Missing TS template ${tid}`);
    assert.ok(pyTpl, `Missing Python template ${tid}`);

    assert.equal(pyTpl.id, tsTpl.id, `${tid} id mismatch`);
    assert.equal(pyTpl.name, tsTpl.name, `${tid} name mismatch`);
    assert.equal(pyTpl.group, tsTpl.group, `${tid} group mismatch`);
    assert.equal(pyTpl.family, tsTpl.family, `${tid} family mismatch`);
    assert.equal(pyTpl.archetype_id, tsTpl.archetypeId, `${tid} archetypeId mismatch`);
    assert.equal(pyTpl.layout_slot, tsTpl.layoutSlot, `${tid} layoutSlot mismatch`);
    assert.equal(pyTpl.accent_role, tsTpl.accentRole, `${tid} accentRole mismatch`);
    assert.equal(pyTpl.default_spring, tsTpl.defaultSpring, `${tid} defaultSpring mismatch`);
    assert.equal(
      pyTpl.default_transition,
      tsTpl.defaultTransition,
      `${tid} defaultTransition mismatch`
    );
    assert.equal(
      pyTpl.default_attachment,
      tsTpl.defaultAttachment,
      `${tid} defaultAttachment mismatch`
    );
    assert.equal(pyTpl.tilt_deg, tsTpl.tiltDeg, `${tid} tiltDeg mismatch`);
  }

  assert.equal(isValidTemplateId("T001"), true);
  assert.equal(isValidTemplateId("T200"), true);
  assert.equal(isValidTemplateId("T000"), false);
  assert.equal(isValidTemplateId("T201"), false);
});

test("Wave 4 Smoke Render: ALL 200 templates (T001-T200) + RTL 9:16 + AtmosphereStage SSR cleanly with zero NaN/undefined", async () => {
  const { TEMPLATE_REGISTRY } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/registry.ts")).href
  );
  const { TemplateRenderer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/TemplateRenderer.tsx")).href
  );
  const { AtmosphereStage, FullBleedBreatherScene } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/atmosphere.tsx")).href
  );

  assert.equal(typeof TemplateRenderer, "function");
  const payload = buildRichSmokePayload();

  // Render every single template T001..T200 with Goal-Gradient strip, DNA, and emotionTone
  for (let i = 0; i < TEMPLATE_REGISTRY.length; i += 1) {
    const tpl = TEMPLATE_REGISTRY[i];
    const html = renderWithRemotionContext(
      React.createElement(TemplateRenderer, {
        templateId: tpl.id,
        payload,
        viewportMode: "16:9",
        direction: "ltr",
        durationInFrames: 90,
        showGoalGradientBar: true,
        chapterIndex: 1,
        totalChapters: 3,
        dna: i % 3 === 0 ? "deep_psychology" : i % 3 === 1 ? "curious_minds" : "athar_dossier",
        emotionTone: i % 4 === 0 ? "tension" : i % 4 === 1 ? "analytical" : i % 4 === 2 ? "stark_fact" : "story",
        isStoryMoment: i === 0 || i === 199,
        showLightLeak: i === 0 || i === 199,
        editorialCallout: `EXHIBIT ${tpl.id}`,
      }),
      { width: 1920, height: 1080, fps: 30, durationInFrames: 90, frame: 24 }
    );
    assertCleanRenderedMarkup(html, `TemplateRenderer[${tpl.id}:${tpl.archetypeId}]`);
  }

  // Representative RTL + 9:16 portrait checks across documentary & psychological presets
  for (const tid of ["T001", "T049", "T091", "T101", "T145", "T196", "T200"]) {
    const rtlHtml = renderWithRemotionContext(
      React.createElement(TemplateRenderer, {
        templateId: tid,
        payload: buildRichSmokePayload({
          headline: "لماذا تخدعنا الانطباعات الأولى؟",
          subtext: "تجارب علم النفس السلوكي تكشف الأثر الخفي.",
          kicker: "ملف التحقيق 04",
          emphasisKeyword: "الانطباعات",
        }),
        viewportMode: "9:16",
        direction: "rtl",
        durationInFrames: 90,
        showGoalGradientBar: true,
        chapterIndex: 1,
        totalChapters: 3,
        dna: "athar_dossier",
        emotionTone: "tension",
      }),
      { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 }
    );
    assertCleanRenderedMarkup(rtlHtml, `RTL-9:16[${tid}]`);
    assert.ok(rtlHtml.includes("rtl"), `Expected dir="rtl" styling for ${tid}`);
  }

  // Breather canvas & AtmosphereStage smoke check
  const breatherHtml = renderWithRemotionContext(
    React.createElement(
      AtmosphereStage,
      { emotionTone: "story", isStoryMoment: true, showLightLeak: true, viewportMode: "16:9", direction: "ltr" },
      React.createElement(FullBleedBreatherScene, {
        quote: "Pause and reset before the next turn in evidence.",
        attribution: "Behavioral Archive",
        chapterLabel: "END OF CHAPTER 01",
        viewportMode: "16:9",
        direction: "ltr",
        emotionTone: "story",
        durationInFrames: 90,
      })
    ),
    { width: 1920, height: 1080, fps: 30, durationInFrames: 90, frame: 20 }
  );
  assertCleanRenderedMarkup(breatherHtml, "AtmosphereStage+FullBleedBreatherScene");
  assert.ok(breatherHtml.includes("END OF CHAPTER 01"));
});

test("Wave 4 Track-B Composition, TrackBThumbnail, ThumbnailComposition, and esbuild bundle sanity check", async () => {
  const { TrackBComposition, TrackBThumbnail } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/track_b/TrackBComposition.tsx")).href
  );
  const { ThumbnailComposition } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/ThumbnailComposition.tsx")).href
  );

  assert.equal(typeof TrackBComposition, "function");
  assert.equal(typeof TrackBThumbnail, "function");
  assert.equal(typeof ThumbnailComposition, "function");

  const visualIrFixture = {
    schema_version: "1.2.0",
    episode_slug: "wave4-smoke-episode",
    channel_visual_dna: "deep_psychology",
    total_frames: 450,
    config: {
      episode_slug: "wave4-smoke-episode",
      topic: "Wave 4 Psychology Retention Test",
      target_duration_sec: 120,
      fps: 30,
      width: 1920,
      height: 1080,
      channel_slug: "deep-psychology-en",
    },
    chapters_manifest: [
      { chapter_index: 1, title: "The Hook", start_frame: 0, end_frame: 270, duration_frames: 270 },
      { chapter_index: 2, title: "Peak Verdict", start_frame: 270, end_frame: 450, duration_frames: 180 },
    ],
    scenes: [
      {
        scene_id: "ch01_sc001",
        chapter_index: 1,
        component: "KineticTitleCard",
        start_frame: 0,
        duration_frames: 90,
        headline: "Why Arbitrary Numbers Steer Decisions?",
        subtext: "The hidden cognitive anchor uncovered in Stanford trials.",
        data_payload: { promise_label: "Behavioral Experiment" },
        fallback_motif: "archival_paper",
        pattern_interrupt: true,
        template_id: "T101",
        emotion_tone: "tension",
        emphasis_keyword: "Numbers",
        editorial_callout: "CASE 101",
        channel_visual_dna: "deep_psychology",
        visual_payload: buildRichSmokePayload(),
      },
      {
        scene_id: "ch01_sc002",
        chapter_index: 1,
        component: "SplitComparison",
        start_frame: 90,
        duration_frames: 90,
        headline: "Myth vs Lab Reality",
        subtext: "Intuition feels accurate yet drifts systematically.",
        data_payload: {
          left_title: "Intuition",
          left_points: ["Fast", "Confident"],
          right_title: "Evidence",
          right_points: ["Measured", "Calibrated"],
        },
        fallback_motif: "split_dossier",
        template_id: "T009",
        emotion_tone: "analytical",
      },
      {
        scene_id: "ch01_sc003",
        chapter_index: 1,
        component: "QuoteSpotlight",
        start_frame: 180,
        duration_frames: 90,
        headline: "Pause & Reset",
        subtext: "Step back before interpreting the next data point.",
        data_payload: { quote_text: "Slow reflection corrects rapid bias." },
        fallback_motif: "breather_canvas",
        template_id: "T091",
        is_breather: true,
        emotion_tone: "story",
      },
      {
        scene_id: "ch02_sc004",
        chapter_index: 2,
        component: "SummaryTakeawayCard",
        start_frame: 270,
        duration_frames: 90,
        headline: "Check Base Rates First",
        subtext: "Anchor awareness breaks the hidden illusion.",
        data_payload: { takeaways: ["Audit initial cues", "Verify sample base"] },
        fallback_motif: "verdict_seal",
        template_id: "T099",
        is_story_moment: true,
        show_light_leak: true,
        emotion_tone: "story",
        pattern_interrupt: true,
      },
      {
        scene_id: "ch02_sc005_legacy",
        chapter_index: 2,
        component: "AnimatedStatCounter",
        start_frame: 360,
        duration_frames: 90,
        headline: "Baseline Adjustment Rate",
        subtext: "Legacy component fallback check without template_id",
        data_payload: { value: 72, metric_suffix: "%", metric_label: "Error Rate" },
        fallback_motif: "stat_card",
      },
    ],
  };

  for (const probeFrame of [15, 195, 290, 380]) {
    const compHtml = renderWithRemotionContext(
      React.createElement(TrackBComposition, {
        visualIr: visualIrFixture,
        chapterIndex: null,
      }),
      { width: 1920, height: 1080, fps: 30, durationInFrames: 450, frame: probeFrame }
    );
    assertCleanRenderedMarkup(compHtml, `TrackBComposition@frame=${probeFrame}`);
  }

  const trackBThumbHtml = renderWithRemotionContext(
    React.createElement(TrackBThumbnail, {
      title: "THE ANCHORING TRAP",
      badge: "CASE FILE #04",
      accentStat: "68%",
      topic: "Cognitive Bias Documentary",
      episodeSlug: "wave4-smoke-episode",
    }),
    { width: 1280, height: 720, fps: 30, durationInFrames: 1, frame: 0 }
  );
  assertCleanRenderedMarkup(trackBThumbHtml, "TrackBThumbnail");

  const thumbHtml = renderWithRemotionContext(
    React.createElement(ThumbnailComposition, {
      title: "THE ANCHORING TRAP",
      badge: "BEHAVIORAL FILE #04",
      accentStat: "68%",
      stampLabel: "CLASSIFIED",
      topic: "Anchoring Illusion",
      direction: "ltr",
    }),
    { width: 1280, height: 720, fps: 30, durationInFrames: 1, frame: 0 }
  );
  assertCleanRenderedMarkup(thumbHtml, "ThumbnailComposition");

  // Bundler sanity check with existing repo esbuild (no new dependencies)
  const bundleResult = await esbuild.build({
    entryPoints: [
      path.join(REPO_ROOT, "src/track_b/TrackBComposition.tsx"),
      path.join(REPO_ROOT, "src/visual_engine/registry.ts"),
    ],
    outdir: path.join(REPO_ROOT, ".cache", "smoke-esbuild-check"),
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    external: ["react", "react-dom", "react/*", "remotion", "@remotion/*"],
  });
  assert.equal(bundleResult.errors.length, 0, "esbuild should report 0 bundle errors");
  assert.equal(bundleResult.outputFiles.length, 2, "Expected 2 bundled output artifacts");
  for (const out of bundleResult.outputFiles) {
    assert.ok(out.contents.byteLength > 500, `Bundled output ${out.path} unexpectedly empty`);
  }
});
