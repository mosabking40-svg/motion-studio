import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as remotion from "remotion";
import {
  build35sMultiStageFixture,
  registerTsxLoader,
  runMotionMatrixVerification,
} from "../scripts/verify_motion_matrix.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

registerTsxLoader();

function renderWithRemotionContext(
  element,
  { width = 1080, height = 1920, fps = 30, durationInFrames = 1050, frame = 0 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "RemotionContextProvider required");
  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: { compositions: [], canvasContent: null, currentCompositionMetadata: null, currentAssetMetadata: null },
    videoContext: {
      id: "motion-engine-test", width, height, fps, durationInFrames,
      defaultProps: {}, props: {}, defaultCodec: null, defaultOutName: null,
      defaultVideoImageFormat: null, defaultPixelFormat: null, defaultProResProfile: null, defaultSampleRate: null,
    },
    timelineContext: { frame: { "motion-engine-test": frame }, isPlaying: () => false, isInsideFreeze: false, audioAndVideoTags: { current: [] } },
    setTimelineContext: {
      seek: null, setFrameWithoutSeek: () => {}, setPlaying: () => {}, setBuffering: () => {},
      subscribePlaying: () => () => {}, subscribeBuffering: () => () => {},
      isPlaying: () => false, isBuffering: () => false,
      frameRef: { current: { "motion-engine-test": frame } }, audioAndVideoTags: { current: [] },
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

const loadMotion = async () => import(pathToFileURL(path.join(REPO_ROOT, "src/motion/index.ts")).href);
const loadStages = async () => import(pathToFileURL(path.join(REPO_ROOT, "src/stages/index.ts")).href);
const loadEngine = async () => import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/collage-engine/index.ts")).href);

test("Motion Matrix Verifier passes G2, G5, ACT, Anti-Slideshow, Word Coverage, Physics & CPU Guard", async () => {
  const report = await runMotionMatrixVerification();
  assert.equal(report.passed, true);
  assert.ok(report.animatedFrameRatio >= 0.98);
  assert.ok(report.maxDeadStreak <= 3);
  assert.ok(report.maxConsecutiveStatic <= 2);
  assert.equal(report.wordCoveragePct, 100);
  assert.equal(report.cpuViolations, 0);
  assert.equal(report.g5Violations, 0);
  assert.equal(report.rtlSvgViolations, 0);
});

test("Physics curves: softLand, snapSettle, accelExit, whipCurve, diveCurve & non-zero entrance scale", async () => {
  const m = await loadMotion();
  assert.equal(m.softLand(0), 0);
  assert.equal(m.softLand(1), 1);
  assert.ok(m.softLand(0.25) > 0.55, "softLand must enter fast");
  assert.ok(m.snapSettle(0.45) > 0.98, "snapSettle must snap fast with micro-overshoot");
  assert.ok(m.computeSpeedDerivative(m.accelExit, 0.98) > 0.5, "accelExit must have active cut-boundary velocity");
  assert.ok(m.whipCurve(0.5) >= 0.45 && m.whipCurve(0.5) <= 0.55);
  assert.ok(m.diveCurve(0.5) > 0.55);
  const ent = m.computeEntranceTransform({ frame: 0, durationFrames: 10, startScale: 0 });
  assert.ok(ent.scale >= 0.84, "Nothing Scales from Zero invariant violated");
  const env = m.computeCutOnMotionEnvelope({ localFrame: 85, durationFrames: 90, exitFrames: 7 });
  assert.equal(env.exiting, true);
});

test("WorldCamera3D & PaperElements SSR: 3D rig, 6-frame smear, Peel, TearApart, VoiceOscilloscope", async () => {
  const m = await loadMotion();
  const camHtml = renderWithRemotionContext(
    React.createElement(m.WorldCamera3D, {
      beatIndex: 1,
      beatStartFrame: 90,
      beatDurationFrames: 90,
      carryTransition: "whip_rtl",
      prevCarryTransition: "whip_rtl",
      children: React.createElement("div", null, "stage"),
    }),
    { frame: 91, fps: 30, durationInFrames: 300 },
  );
  assert.ok(camHtml.includes('data-component="WorldCamera3D"'));
  assert.ok(camHtml.includes('data-smear-active="true"'));
  assert.ok(camHtml.includes('data-layer="directional-motion-smear"'));

  const peelHtml = renderWithRemotionContext(
    React.createElement(m.PaperPeelTransition, { localFrame: 4, durationFrames: 12, children: React.createElement("div", null, "in") }),
    { frame: 4 },
  );
  assert.ok(peelHtml.includes('data-component="PaperPeelTransition"'));

  const tearHtml = renderWithRemotionContext(
    React.createElement(m.TearApartTransition, { localFrame: 3, durationFrames: 11 }),
    { frame: 3 },
  );
  assert.ok(tearHtml.includes('data-component="TearApartTransition"'));

  const rmsArray = Array.from({ length: 60 }, (_, i) => Number((0.1 + 0.8 * Math.abs(Math.sin(i * 0.3))).toFixed(3)));
  const oscHtml = renderWithRemotionContext(
    React.createElement(m.VoiceOscilloscope, { voiceRms30fps: rmsArray }),
    { frame: 18, fps: 30 },
  );
  assert.ok(oscHtml.includes('data-component="VoiceOscilloscope"'));
  assert.ok(oscHtml.includes('data-has-rms="true"'));
});

test("All 4 new programmatic stages + 3-plane parallax editorial_scene_full render crisp HTML RTL (zero <svg><text>)", async () => {
  const s = await loadStages();
  const engine = await loadEngine();

  const heroHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "لا تتوقف عند أول ألم",
      sceneStartFrame: 0,
      durationFrames: 90,
      highlightWords: ["أول"],
    }),
    { frame: 42 },
  );
  assert.ok(heroHtml.includes('data-component="HeroKineticTypeStage"'));
  assert.ok(heroHtml.includes('data-strike="true"'));
  assert.equal(heroHtml.includes("<text"), false);

  const gaugePreHtml = renderWithRemotionContext(
    React.createElement(s.AnimatedGaugeStage, {
      initialPct: 40,
      finalPct: 60,
      barrierLabelAr: "وهم التعب",
      breakOnWord: "تكتشف",
      sceneStartFrame: 0,
      durationFrames: 120,
    }),
    { frame: 20 },
  );
  assert.ok(gaugePreHtml.includes('data-component="AnimatedGaugeStage"'));
  assert.ok(gaugePreHtml.includes('data-barrier-broken="false"'));

  const gaugeBreakHtml = renderWithRemotionContext(
    React.createElement(s.AnimatedGaugeStage, {
      initialPct: 40,
      finalPct: 60,
      barrierLabelAr: "وهم التعب",
      sceneStartFrame: 0,
      durationFrames: 120,
    }),
    { frame: 95 },
  );
  assert.ok(gaugeBreakHtml.includes('data-barrier-broken="true"'));
  assert.ok(gaugeBreakHtml.includes("60%"));

  const prismHtml = renderWithRemotionContext(
    React.createElement(s.VectorPrismStage, {
      nodes: [
        { id: "n1", label_ar: "الألم", icon_shape: "brain", x: 0.24, y: 0.36 },
        { id: "n2", label_ar: "الحاجز", icon_shape: "barrier", x: 0.52, y: 0.50 },
        { id: "n3", label_ar: "القرار", icon_shape: "shield", x: 0.78, y: 0.32 },
      ],
      edges: [
        { from: "n1", to: "n2", curve: 0.2 },
        { from: "n2", to: "n3", curve: -0.2 },
      ],
      morphFrom: "chain",
      morphTo: "shield",
      durationFrames: 120,
    }),
    { frame: 50 },
  );
  assert.ok(prismHtml.includes('data-component="VectorPrismStage"'));
  assert.ok(prismHtml.includes('data-prism-label="n1"'));
  assert.equal(prismHtml.includes("<text"), false);

  const splitHtml = renderWithRemotionContext(
    React.createElement(s.SplitWipeCompareStage, {
      comparisonData: {
        sideALabel: "الاستسلام",
        sideAText: "التوقف المبكر",
        sideBLabel: "الاستمرار",
        sideBText: "تجاوز 60%",
        positiveSide: "B",
      },
      durationFrames: 120,
    }),
    { frame: 35 },
  );
  assert.ok(splitHtml.includes('data-component="SplitWipeCompareStage"'));
  assert.ok(splitHtml.includes("الاستسلام") && splitHtml.includes("الاستمرار"));

  const ed3pHtml = renderWithRemotionContext(
    React.createElement(engine.CutoutPropStage, {
      fallbackMediaUrl: "assets/demo/runner.png",
      isEditorialSceneFull: true,
      focalX: 0.62,
      focalY: 0.42,
      durationFrames: 90,
    }),
    { frame: 30 },
  );
  assert.equal(ed3pHtml.includes('data-full-bleed="true"'), true);
  assert.equal(ed3pHtml.includes('data-layer="optical-focus-reticle"'), false, "Crosshair reticle must be removed on Shorts");
  assert.equal(ed3pHtml.includes('data-layer="parallax-foreground-hud"'), false, "Ruler ticks must be removed on Shorts");
});

test("Regression: GlobalKaraokeCaptions NEVER freezes during 00:17-00:21 comparison beat & scrim PNG exists", async () => {
  const engine = await loadEngine();
  const { scenes, timings, fps, durationInFrames } = build35sMultiStageFixture(30);
  const globalWords = engine.buildGlobalWordTimeline(scenes, timings.scenes, [], fps, durationInFrames);

  // Sample 00:17 (f=510), 00:18.5 (f=555), 00:20 (f=600) across Scene04 comparison beat
  const renderedAt = [510, 555, 600].map((frame) =>
    renderWithRemotionContext(
      React.createElement(engine.GlobalKaraokeCaptions, {
        globalWords,
        highlightWords: ["60%"],
        accent: "gold",
      }),
      { frame, fps, durationInFrames },
    ),
  );
  assert.ok(
    renderedAt.some((h) => h.includes("تكسر") || h.includes("الحاجز") || h.includes("وتكتشف") || h.includes("60%")),
    "Comparison beat 00:17-00:21 must advance through 'تكسر الحاجز وتكتشف 60%' without freezing on 'الألم. القلة'",
  );
  assert.equal(
    renderedAt.every((h) => h.includes("الألم.") && h.includes("القلة")),
    false,
    "Captions must NOT remain stuck on 'الألم. القلة' across 00:17-00:21",
  );

  assert.equal(fs.existsSync(path.join(REPO_ROOT, "public/assets/static_caption_scrim.png")), true);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "public/assets/static_caption_scrim_16x9.png")), true);
});

test("Live-Shape tiktok_viral Wiring: motion_spec mounts 4 new stages, ZERO cutouts/chrome/stamps/reticle, raised 24% 2-3w captions & dHash dedup", async () => {
  const engine = await loadEngine();
  const layout = await import(pathToFileURL(path.join(REPO_ROOT, "src/stages/layoutContract.ts")).href);
  const { InfiniteDeskCamera } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/InfiniteDeskCamera.tsx")).href);

  const fps = 30;
  const durationInFrames = 900; // 30s
  // Exact live draft-props.json shape emitted by cloud_director.py for tiktok_viral
  const liveShortScenes = [
    {
      id: "Scene01",
      display_text: "تعبك يضيع بلا قيمة",
      displayText: "تعبك يضيع بلا قيمة",
      spokenText: "تعبك يضيع بلا قيمة",
      visual_mode: "editorial_scene_full",
      media_url: "assets/live/s1.png",
      dhash_hex: "0000000000000000",
      stamp_text: "فخ",
      motion_spec: { stage_type: "hero_kinetic", carry_transition: "whip_rtl", pacing_class: "punch" },
      highlight_words: ["تعبك", "قيمة"],
    },
    {
      id: "Scene02",
      display_text: "أنت تهدر 80% من وقتك وتكتشف 20% فقط.",
      displayText: "أنت تهدر 80% من وقتك وتكتشف 20% فقط.",
      spokenText: "أنت تهدر ثمانين بالمئة من وقتك وتكتشف عشرين بالمئة فقط.",
      visual_mode: "editorial_scene_full",
      media_url: "assets/live/s2.png",
      dhash_hex: "ffffffffffffffff",
      motion_spec: { stage_type: "gauge_barrier", initial_pct: 80, final_pct: 80, barrier_label_ar: "الهدر", carry_transition: "dive_push" },
    },
    {
      id: "Scene03",
      display_text: "الأغلب يركض بينما القلة تبني النظام.",
      displayText: "الأغلب يركض بينما القلة تبني النظام.",
      spokenText: "الأغلب يركض بينما القلة تبني النظام.",
      template: "split_contrast",
      visual_mode: "editorial_scene_full",
      media_url: "assets/live/s3.png",
      dhash_hex: "0f0f0f0f0f0f0f0f",
      comparisonData: { sideALabel: "الركض الأعمى", sideBLabel: "بناء النظام", positiveSide: "B" },
      motion_spec: { stage_type: "split_wipe", carry_transition: "tear_apart" },
    },
    {
      id: "Scene04",
      display_text: "ثلاثة لصوص يسرقون تركيزك: التنبيهات، التشتت، والتأجيل",
      displayText: "ثلاثة لصوص يسرقون تركيزك: التنبيهات، التشتت، والتأجيل",
      spokenText: "ثلاثة لصوص يسرقون تركيزك: التنبيهات، التشتت، والتأجيل",
      template: "pause_dossier",
      checklist_items: ["التنبيهات", "التشتت", "التأجيل"],
      visual_mode: "editorial_scene_full",
      media_url: "assets/live/s4.png",
      dhash_hex: "a5a5a5a5a5a5a5a5",
      motion_spec: {
        stage_type: "vector_prism",
        morph_from: "chain",
        morph_to: "shield",
        nodes: [
          { id: "n1", label_ar: "التنبيهات", icon_shape: "brain", x: 0.24, y: 0.34 },
          { id: "n2", label_ar: "التشتت", icon_shape: "barrier", x: 0.52, y: 0.50 },
          { id: "n3", label_ar: "التأجيل", icon_shape: "target", x: 0.78, y: 0.32 },
        ],
        edges: [
          { from: "n1", to: "n2", curve: 0.2 },
          { from: "n2", to: "n3", curve: -0.2 },
        ],
      },
    },
    {
      id: "Scene05",
      display_text: "المشهد الخامس يحاول تكرار صورة مشابهة",
      displayText: "المشهد الخامس يحاول تكرار صورة مشابهة",
      spokenText: "المشهد الخامس يحاول تكرار صورة مشابهة",
      visual_mode: "integrated_cutout",
      cutout_url: "assets/live/s5_cutout.png",
      media_url: "assets/live/s2.png", // duplicate path!
      dhash_hex: "fffffffffffffffe", // hamming=1 near-duplicate of Scene02!
    },
  ];
  const liveTimings = {
    fps,
    totalFrames: durationInFrames,
    scenes: liveShortScenes.map((sc, i) => ({
      sceneId: sc.id,
      startFrame: i * 180,
      endFrame: (i + 1) * 180,
      durationFrames: 180,
      startMs: i * 6000,
      endMs: (i + 1) * 6000,
      wordCount: sc.display_text.split(/\s+/).length,
    })),
    words: [],
  };

  const slices = engine.buildCollageBeatTimeline(liveShortScenes, liveTimings, fps, durationInFrames, { isVertical: true });
  const stageKinds = slices.map((s) => s.stageKind);
  assert.ok(stageKinds.includes("hero_kinetic"), `Expected hero_kinetic in ${stageKinds}`);
  assert.ok(stageKinds.includes("gauge_barrier"), `Expected gauge_barrier in ${stageKinds}`);
  assert.ok(stageKinds.includes("split_wipe"), `Expected split_wipe in ${stageKinds}`);
  assert.ok(stageKinds.includes("vector_prism"), `Expected vector_prism in ${stageKinds}`);
  assert.equal(stageKinds.includes("data_hud"), false, "Legacy data_hud must NOT mount on Shorts");
  assert.equal(stageKinds.includes("checklist_beat"), false, "Legacy static checklist_beat must NOT mount on Shorts");

  // Zero cutoutUrl, zero stampText on any vertical Short slice
  for (const sl of slices) {
    assert.equal(sl.cutoutUrl, null, `Cutout leaked into Short slice ${sl.id}`);
    assert.equal(sl.stampText, null, `Corner stamp leaked into Short slice ${sl.id}`);
    assert.equal(sl.isEditorialSceneFull, true, `Short slice ${sl.id} must enforce full-bleed editorial mode`);
  }

  // Duplicate image path & near-duplicate dHash on Scene05 MUST be cleared
  const s5Slices = slices.filter((sl) => sl.scene.id === "Scene05");
  assert.ok(s5Slices.every((sl) => sl.mediaUrl !== "assets/live/s2.png"), "Duplicate image path leaked on Scene05");
  assert.equal(engine.dhashHexHammingDistance("ffffffffffffffff", "fffffffffffffffe"), 1);

  // Verify InfiniteDeskCamera renders ZERO PaperCollageChrome & ZERO VoiceOscilloscope on 9:16
  const deskHtml = renderWithRemotionContext(
    React.createElement(InfiniteDeskCamera, {
      slug: "live-short",
      scenes: liveShortScenes,
      timings: liveTimings,
      episodeTitle: "لماذا يضيع 80% من تعبك بلا قيمة",
      collageMode: true,
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: 200 },
  );
  assert.equal(deskHtml.includes('data-component="PaperCollageChrome"'), false, "PaperCollageChrome must NOT render on vertical Shorts");
  assert.equal(deskHtml.includes('data-chrome="episode-title-strip"'), false, "Cropped top-right title box must NOT render on Shorts");
  assert.equal(deskHtml.includes('data-chrome="station-pill"'), false, "Top station pill must NOT render on Shorts");
  assert.equal(deskHtml.includes('data-component="VoiceOscilloscope"'), false, "VoiceOscilloscope must NOT render on Shorts");
  assert.equal(deskHtml.includes('data-component="StampOverlay"'), false, "StampOverlay must NOT render on Shorts");
  assert.equal(deskHtml.includes('data-layer="optical-focus-reticle"'), false, "Crosshair reticle must NOT render on Shorts");
  assert.equal(deskHtml.includes('data-layer="notebook-grid"'), false, "Notebook grid clutter must NOT render on Shorts");

  // Verify CollageBeatRenderer actually mounts each of the 4 new motion stages live
  for (const kind of ["hero_kinetic", "gauge_barrier", "split_wipe", "vector_prism"]) {
    const targetSlice = slices.find((s) => s.stageKind === kind);
    assert.ok(targetSlice, `Missing slice for ${kind}`);
    const html = renderWithRemotionContext(
      React.createElement(engine.CollageBeatRenderer, {
        slice: targetSlice,
        beatGlobalIndex: 1,
        sceneWords: [],
        fps,
      }),
      { width: 1080, height: 1920, fps, durationInFrames, frame: 45 },
    );
    const expectedComp =
      kind === "hero_kinetic" ? "HeroKineticTypeStage"
        : kind === "gauge_barrier" ? "AnimatedGaugeStage"
          : kind === "split_wipe" ? "SplitWipeCompareStage"
            : "VectorPrismStage";
    assert.ok(html.includes(`data-component="${expectedComp}"`), `${expectedComp} failed to mount for stageKind=${kind}`);
    assert.equal(html.includes('data-component="StampOverlay"'), false, `${expectedComp} must have ZERO corner stamps`);
  }

  // Verify TikTok safe-zone captions (bottom: 24%, 2-3 word chunks, 100% word coverage, above layoutContract band)
  assert.ok(layout.VERTICAL_SUBTITLE_SAFE_Y <= 1300, `Expected VERTICAL_SUBTITLE_SAFE_Y <= 1300, got ${layout.VERTICAL_SUBTITLE_SAFE_Y}`);
  const globalWords = engine.buildGlobalWordTimeline(liveShortScenes, liveTimings.scenes, [], fps, durationInFrames);
  const expectedWordCount = liveShortScenes.flatMap((s) => s.display_text.trim().split(/\s+/).filter(Boolean)).length;
  assert.equal(globalWords.length, expectedWordCount, "100% word coverage required in GlobalKaraokeCaptions");
  const verticalChunks = engine.chunkKaraokeCaptionPhrases(globalWords, fps, { maxWords: 3, minWords: 2, maxDurationSec: 1.8 });
  assert.ok(verticalChunks.every((c) => c.words.length <= 3), "Vertical Short caption chunks must be <= 3 words");
  const capHtml = renderWithRemotionContext(
    React.createElement(engine.GlobalKaraokeCaptions, {
      globalWords,
      highlightWords: ["80%"],
      accent: "gold",
    }),
    { width: 1080, height: 1920, fps, durationInFrames, frame: 220 },
  );
  assert.ok(capHtml.includes('data-safe-zone="tiktok-24pct"'));
  assert.ok(capHtml.includes("bottom:24%"), `Expected bottom:24% safe zone, got: ${capHtml.slice(0, 320)}`);
});
