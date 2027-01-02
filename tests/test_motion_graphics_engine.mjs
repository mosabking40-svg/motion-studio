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

test("Stage contrast & fallback guards: non-empty Arabic text, frame-4 opacity>=0.9, elevated base, no blackout overlays & zero GPU-heavy CSS", async () => {
  const s = await loadStages();
  const engine = await loadEngine();
  const { shouldSuppressCaptionScrim } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href);

  // 1) All 4 stages render non-empty Arabic text even when optional motion_spec subfields are omitted
  const hasArabic = (html) => /[\u0600-\u06FF]{2,}/.test(html.replace(/<[^>]+>/g, " "));
  const fallbackNarration = "أنت تهدر 80% من وقتك لكنك تستطيع بناء النظام";

  const heroEmptyHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "",
      fallbackText: fallbackNarration,
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/live/s1.png",
    }),
    { frame: 4 },
  );
  assert.ok(hasArabic(heroEmptyHtml), "HeroKineticTypeStage must fall back to non-empty Arabic text");
  assert.ok(heroEmptyHtml.includes("أنت") || heroEmptyHtml.includes("تهدر"), "HeroKineticTypeStage must display fallbackText words");
  assert.ok(heroEmptyHtml.includes('data-backdrop-src="assets/live/s1.png"'), "HeroKineticTypeStage must prefer mediaUrl backdrop");

  const splitEmptyHtml = renderWithRemotionContext(
    React.createElement(s.SplitWipeCompareStage, {
      comparisonData: undefined,
      fallbackText: fallbackNarration,
      durationFrames: 90,
      mediaUrl: "assets/live/s2.png",
    }),
    { frame: 4 },
  );
  assert.ok(hasArabic(splitEmptyHtml), "SplitWipeCompareStage must fall back to non-empty Arabic text");
  assert.ok(splitEmptyHtml.includes("#3D1419") && splitEmptyHtml.includes("#332810"), "SplitWipeCompareStage must render crimson vs gold-bronze panels");

  const prismEmptyHtml = renderWithRemotionContext(
    React.createElement(s.VectorPrismStage, {
      nodes: [],
      fallbackText: fallbackNarration,
      durationFrames: 90,
      mediaUrl: "assets/live/s3.png",
    }),
    { frame: 4 },
  );
  assert.ok(prismEmptyHtml.includes('data-component="VectorPrismStage"'), "VectorPrismStage must NEVER return null on empty nodes");
  assert.ok(hasArabic(prismEmptyHtml), "VectorPrismStage must synthesize non-empty Arabic labels when nodes are missing");
  assert.ok(prismEmptyHtml.includes("#1F2633") && prismEmptyHtml.includes("#E5C158"), "VectorPrismStage must render bold #1F2633 architectural cards with #E5C158 border");

  const gaugeEmptyHtml = renderWithRemotionContext(
    React.createElement(s.AnimatedGaugeStage, {
      initialPct: 0,
      fallbackText: fallbackNarration,
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/live/s4.png",
    }),
    { frame: 4 },
  );
  assert.ok(gaugeEmptyHtml.includes('data-component="AnimatedGaugeStage"'), "AnimatedGaugeStage must NEVER return null when initialPct is omitted/0");
  assert.ok(gaugeEmptyHtml.includes('data-initial-pct="80"'), "AnimatedGaugeStage must extract grounded 80% from fallbackText");
  assert.ok(hasArabic(gaugeEmptyHtml), "AnimatedGaugeStage must render non-empty Arabic context header");
  assert.ok(gaugeEmptyHtml.includes("height:56px"), "AnimatedGaugeStage progress track must be 56px tall");

  // Also test zero-text absolute fallback on HeroKineticTypeStage & VectorPrismStage
  const heroTotalBlankHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, { displayText: "", sceneStartFrame: 0, durationFrames: 60 }),
    { frame: 4 },
  );
  assert.ok(hasArabic(heroTotalBlankHtml), "HeroKineticTypeStage must never render blank frame even with empty displayText & fallbackText");

  // 2) Verify CollageBeatRenderer wires fallbackText + mediaUrl and handles empty split_wipe comparisonData
  const splitNoCompSlice = {
    id: "SceneSplit-empty",
    scene: { id: "SceneSplit", display_text: "الأغلب يركض بينما القلة تبني", visual_mode: "editorial_scene_full", media_url: "assets/live/s5.png" },
    sceneIndex: 2,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 90,
    durationFrames: 90,
    stageKind: "split_wipe",
    transitionKind: "cut",
    shotSize: "medium",
    accent: "gold",
    stationLabel: "المحطة 2",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: "assets/live/s5.png",
  };
  const routedSplitHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: splitNoCompSlice,
      beatGlobalIndex: 2,
      sceneWords: [],
      fps: 30,
    }),
    { frame: 4 },
  );
  assert.ok(routedSplitHtml.includes('data-component="SplitWipeCompareStage"'));
  assert.ok(routedSplitHtml.includes('data-backdrop-src="assets/live/s5.png"'));

  // 3) Frame-4 opacity >= 0.9 on all 4 rendered stages (no slow blank fade-in)
  for (const [name, html] of [
    ["HeroKineticTypeStage", heroEmptyHtml],
    ["SplitWipeCompareStage", splitEmptyHtml],
    ["VectorPrismStage", prismEmptyHtml],
    ["AnimatedGaugeStage", gaugeEmptyHtml],
  ]) {
    const lowOpacityHits = [...html.matchAll(/opacity:\s*(0?\.\d+|0)(?:[;"\s]|$)/gi)]
      .map((m) => Number(m[1]))
      .filter((v) => v < 0.89);
    // Allow intentional decorative backdrop/accent lines (0.35, 0.42, 0.48, 0.5, 0.78),
    // but ensure primary text/card zones render at opacity >= 0.9 by frame 4.
    const actZoneMatch = html.match(/data-act-zone="[^"]+"[^>]*style="([^"]*)"/i);
    if (actZoneMatch) {
      const zoneOp = actZoneMatch[1].match(/opacity:\s*([0-9.]+)/i);
      if (zoneOp) {
        assert.ok(Number(zoneOp[1]) >= 0.9, `${name} active zone opacity=${zoneOp[1]} must be >= 0.9 by frame 4`);
      }
    }
    const prismNodeMatch = html.match(/data-prism-node="[^"]+"[^>]*data-prism-state="active"[^>]*style="([^"]*)"/i);
    if (prismNodeMatch) {
      const nodeOp = prismNodeMatch[1].match(/opacity:\s*([0-9.]+)/i);
      if (nodeOp) {
        assert.ok(Number(nodeOp[1]) >= 0.9, `${name} active prism card opacity=${nodeOp[1]} must be >= 0.9 by frame 4`);
      }
    }
    const htmlWithoutLocked = html.replace(/<div[^>]*data-prism-state="locked"[^>]*style="[^"]*"/gi, "<div");
    const nonLockedLowOpacity = [...htmlWithoutLocked.matchAll(/opacity:\s*(0?\.\d+|0)(?:[;"\s]|$)/gi)]
      .map((m) => Number(m[1]))
      .filter((v) => v < 0.89);
    assert.ok(
      nonLockedLowOpacity.every((v) => v >= 0.2),
      `${name} contains unexpectedly faint element opacity ${nonLockedLowOpacity}`,
    );
  }

  // 4) Enforce high-contrast palette tokens, elevated base, no rgba(0,0,0,0.8+) blackout, Cinema-CPU lighting, and zero WebGL/<svg><text>
  const stageFiles = [
    "src/stages/HeroKineticTypeStage.tsx",
    "src/stages/SplitWipeCompareStage.tsx",
    "src/stages/VectorPrismStage.tsx",
    "src/stages/AnimatedGaugeStage.tsx",
  ];
  for (const rel of stageFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n\r]*/g, "");
    assert.ok(codeOnly.includes("#161B24"), `${rel} must use elevated base #161B24`);
    assert.ok(codeOnly.includes("#FAF6EE"), `${rel} must use crisp ivory foreground #FAF6EE`);
    assert.ok(codeOnly.includes("#F2C94C") || codeOnly.includes("#D4AF37"), `${rel} must use luminous gold #F2C94C / #D4AF37`);
    assert.equal(/background(?:Color|Image)?\s*:\s*["'`][^"'`]*rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*(?:0?\.[89]\d*|1(?:\.0+)?)\s*\)/i.test(codeOnly), false, `${rel} must NOT stack rgba(0,0,0,0.8+) blackout overlays`);
    assert.equal(/\bwebgl2?\b|from\s+["']three["']|@remotion\/three|\bthree\.js\b|<text\b/i.test(codeOnly), false, `${rel} violated WebGL / no-<svg><text> invariant`);
    assert.ok(codeOnly.includes("studio-rim-glow"), `${rel} must include subtle Cinema-CPU studio rim lighting`);
    assert.ok(codeOnly.includes("boxShadow"), `${rel} must include elevated Cinema-CPU card shadow`);
  }

  // 5) static_caption_scrim.png stays strictly OFF HeroKineticTypeStage & ArchivalDocStage
  assert.equal(shouldSuppressCaptionScrim("hero_kinetic"), true);
  assert.equal(shouldSuppressCaptionScrim("archival_doc"), true);
  assert.equal(shouldSuppressCaptionScrim("split_wipe"), false);
  assert.equal(shouldSuppressCaptionScrim("vector_prism"), false);
  assert.equal(shouldSuppressCaptionScrim("gauge_barrier"), false);
});

test("Cinema-CPU Phase 1: 30fps timing parity (no 2x drift), CameraMotionBlur 180deg, CinemaAtmosphere bokeh & typography depth", async () => {
  const m = await loadMotion();
  const s = await loadStages();
  const engine = await loadEngine();
  const { BRAND_CONFIG, resolvePlatformFps } = await import(pathToFileURL(path.join(REPO_ROOT, "src/config/brand.ts")).href);
  const { normalizeTimingsToFps } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/timingUtils.ts")).href);
  const { computeTrackATailHoldFrames, calculateUniversalMetadata } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href);
  const { InfiniteDeskCamera } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/InfiniteDeskCamera.tsx")).href);

  // 1) 30fps Short defaults & duration_drift_sec < 0.3s
  assert.equal(BRAND_CONFIG.canvas.fps, 30);
  assert.equal(resolvePlatformFps("tiktok"), 30);
  assert.equal(computeTrackATailHoldFrames(30), 5, "30fps tail hold must be 5 frames (~0.17s after last spoken word)");

  // Convert legacy 60fps timings (30.0s = 1800 frames) -> 30fps timeline (900 frames + 5f hold = 905)
  const legacy60Timings = {
    slug: "legacy-60",
    voice: "Orus",
    fps: 60,
    totalMs: 30000,
    audioDurationMs: 30000,
    loopTailFrames: 0,
    totalFrames: 1800,
    usedFallbackTimings: false,
    seamlessLoop: true,
    scenes: [
      { sceneId: "Scene01", startMs: 0, endMs: 15000, startFrame: 0, endFrame: 900, durationFrames: 900, wordCount: 2 },
      { sceneId: "Scene02", startMs: 15000, endMs: 30000, startFrame: 900, endFrame: 1800, durationFrames: 900, wordCount: 2 },
    ],
    words: [
      { word: "الأولى", sceneId: "Scene01", startMs: 0, endMs: 600, startFrame: 0, endFrame: 36 },
      { word: "الثانية", sceneId: "Scene01", startMs: 12000, endMs: 12800, startFrame: 720, endFrame: 768 },
      { word: "الثالثة", sceneId: "Scene02", startMs: 15500, endMs: 16200, startFrame: 930, endFrame: 972 },
      { word: "الأخيرة", sceneId: "Scene02", startMs: 28800, endMs: 29600, startFrame: 1728, endFrame: 1776 },
    ],
  };
  const meta30 = await calculateUniversalMetadata({
    props: {
      slug: "nonexistent-cinema-short-slug",
      platform: "tiktok",
      seamless_loop: true,
      script: { slug: "legacy-60", platform: "tiktok", title: "اختبار", scenes: [{ id: "Scene01", displayText: "الأولى الثانية", spokenText: "الأولى الثانية", emotion: "hook" }] },
      timings: legacy60Timings,
    },
    defaultProps: {},
    abortSignal: new AbortController().signal,
    compositionId: "AtharFactoryVideo",
    isRendering: false,
  });
  assert.equal(meta30.fps, 30);
  assert.equal(meta30.durationInFrames, 905, "Legacy 60fps 30s timings must rescale cleanly to 900 + 5 = 905 @ 30fps (no 2x speed drift!)");
  const driftSec = Math.abs(meta30.durationInFrames / 30 - 30.0);
  assert.ok(driftSec < 0.3, `Expected duration drift < 0.3s, got ${driftSec.toFixed(3)}s`);

  const norm30 = normalizeTimingsToFps(legacy60Timings, 30, 905);
  assert.equal(norm30.fps, 30);
  assert.equal(norm30.scenes[0].endFrame, 450);
  assert.equal(norm30.scenes[1].startFrame, 450);
  assert.equal(norm30.scenes[1].endFrame, 905);
  assert.equal(norm30.words.length, 4);
  assert.equal(norm30.words[1].startFrame, 360, "12000ms @ 30fps must map to exact frame 360");
  assert.equal(norm30.words[3].startFrame, 864, "28800ms @ 30fps must map to exact frame 864");

  // 2) Real 180° shutter CameraMotionBlur integration & removal of legacy smear when samples > 1
  const blurOnHtml = renderWithRemotionContext(
    React.createElement(m.WorldCamera3D, {
      beatIndex: 1,
      beatStartFrame: 90,
      beatDurationFrames: 90,
      carryTransition: "whip_rtl",
      prevCarryTransition: "whip_rtl",
      motionBlurSamples: 6,
      shutterAngle: 180,
      children: React.createElement("div", null, "cinema-stage"),
    }),
    { frame: 94, fps: 30, durationInFrames: 300 },
  );
  assert.ok(blurOnHtml.includes('data-motion-blur-active="true"'));
  assert.ok(blurOnHtml.includes('data-motion-blur-samples="6"'));
  assert.ok(blurOnHtml.includes('data-shutter-angle="180"'));
  assert.equal(blurOnHtml.includes('data-layer="directional-motion-smear"'), false, "Legacy smear hack must be disabled when CameraMotionBlur is active");
  assert.ok(blurOnHtml.includes("plus-lighter"), "Real @remotion/motion-blur CameraMotionBlur must render multi-sample plus-lighter layers");

  const blurOffHtml = renderWithRemotionContext(
    React.createElement(m.WorldCamera3D, {
      beatIndex: 1,
      beatStartFrame: 90,
      beatDurationFrames: 90,
      carryTransition: "whip_rtl",
      prevCarryTransition: "whip_rtl",
      motionBlurSamples: 1,
      children: React.createElement("div", null, "fast-check"),
    }),
    { frame: 91, fps: 30, durationInFrames: 300 },
  );
  assert.ok(blurOffHtml.includes('data-motion-blur-active="false"'));
  assert.ok(blurOffHtml.includes('data-motion-blur-samples="1"'));

  // 3) CinemaAtmosphere bokeh dust layer (14-18 motes, blur 1..4px, opacity 0.15..0.38)
  const atmosHtml = renderWithRemotionContext(
    React.createElement(m.CinemaAtmosphere, { moteCount: 16, seedKey: "test-bokeh" }),
    { frame: 25, fps: 30, durationInFrames: 300 },
  );
  assert.ok(atmosHtml.includes('data-component="CinemaAtmosphere"'));
  assert.ok(atmosHtml.includes('data-mote-count="16"'));
  const moteMatches = [...atmosHtml.matchAll(/data-bokeh-mote="\d+"/g)];
  assert.equal(moteMatches.length, 16);
  const blurVals = [...atmosHtml.matchAll(/blur\(([0-9.]+)px\)/g)].map((x) => Number(x[1]));
  assert.equal(blurVals.length, 16);
  assert.ok(blurVals.every((b) => b >= 1.0 && b <= 4.0), `Bokeh blur must stay in [1..4px], got ${blurVals}`);
  const opVals = [...atmosHtml.matchAll(/opacity:\s*([0-9.]+)/g)].map((x) => Number(x[1]));
  assert.ok(opVals.every((o) => o >= 0.15 && o <= 0.38), `Bokeh opacity must stay in [0.15..0.38], got ${opVals}`);

  // Mounted inside InfiniteDeskCamera on vertical Shorts with default samples=6
  const shortScene = [
    {
      id: "Scene01",
      display_text: "حقيقة واضحة في ثلاثين إطاراً",
      displayText: "حقيقة واضحة في ثلاثين إطاراً",
      spokenText: "حقيقة واضحة في ثلاثين إطاراً",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s1.png",
      motion_spec: { stage_type: "hero_kinetic", carry_transition: "whip_rtl" },
    },
  ];
  const shortTimings = {
    fps: 30,
    totalFrames: 120,
    scenes: [{ sceneId: "Scene01", startMs: 0, endMs: 4000, startFrame: 0, endFrame: 120, durationFrames: 120, wordCount: 5 }],
    words: [],
  };
  const deskHtml = renderWithRemotionContext(
    React.createElement(InfiniteDeskCamera, {
      slug: "cinema-test",
      scenes: shortScene,
      timings: shortTimings,
      collageMode: true,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 18 },
  );
  assert.ok(deskHtml.includes('data-component="CinemaAtmosphere"'), "CinemaAtmosphere must mount on vertical Shorts");
  assert.ok(deskHtml.includes('data-motion-blur-active="true"'), "Shorts must default to real CameraMotionBlur active");
  assert.ok(deskHtml.includes('data-motion-blur-samples="6"'), "Shorts must default to samples=6");

  // 4) Typography depth shadows on GlobalKaraokeCaptions & HeroKineticTypeStage
  const capDepthHtml = renderWithRemotionContext(
    React.createElement(engine.GlobalKaraokeCaptions, {
      globalWords: [{ word: "الحقيقة", startFrame: 0, endFrame: 25 }],
      highlightWords: ["الحقيقة"],
      accent: "gold",
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 5 },
  );
  assert.ok(capDepthHtml.includes("text-shadow:"), "GlobalKaraokeCaptions must include editorial text-shadow depth");
  const heroDepthHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "لا تتوقف عند أول ألم",
      sceneStartFrame: 0,
      durationFrames: 90,
      highlightWords: ["أول"],
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 15 },
  );
  assert.ok(heroDepthHtml.includes("text-shadow:"), "HeroKineticTypeStage must include multi-layered editorial text-shadow");
  assert.ok(heroDepthHtml.includes('data-layer="studio-rim-glow"'), "HeroKineticTypeStage must render studio rim glow");
});

test("audio_only_export fast path mounts AudioRig cleanly without visual stages or CameraMotionBlur", async () => {
  const { UniversalVideo } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href
  );
  const PlaybackRateProvider = remotion?.Internals?.PlaybackRateContext?.Provider;
  assert.ok(PlaybackRateProvider, "PlaybackRateContext.Provider required");

  const wrapWithAudioContext = (element) =>
    React.createElement(
      PlaybackRateProvider,
      { value: { playbackRate: 1, setPlaybackRate: () => {} } },
      element,
    );

  const propsBase = {
    slug: "audio-fast-path-test",
    platform: "tiktok",
    fps: 30,
    cinema_motion_blur_samples: 6,
    script: {
      slug: "audio-fast-path-test",
      platform: "tiktok",
      title: "اختبار الصوت السريع",
      scenes: [
        {
          id: "Scene01",
          display_text: "حقيقة واضحة في ثلاثين إطاراً",
          displayText: "حقيقة واضحة في ثلاثين إطاراً",
          spokenText: "حقيقة واضحة في ثلاثين إطاراً",
          visual_mode: "editorial_scene_full",
          media_url: "assets/demo/s1.png",
          motion_spec: { stage_type: "hero_kinetic", carry_transition: "whip_rtl" },
        },
      ],
    },
    timings: {
      slug: "audio-fast-path-test",
      voice: "Orus",
      fps: 30,
      totalMs: 4000,
      audioDurationMs: 4000,
      loopTailFrames: 0,
      totalFrames: 120,
      usedFallbackTimings: false,
      seamlessLoop: true,
      scenes: [
        {
          sceneId: "Scene01",
          startMs: 0,
          endMs: 4000,
          startFrame: 0,
          endFrame: 120,
          durationFrames: 120,
          wordCount: 5,
        },
      ],
      words: [],
    },
  };

  const audioOnlyHtml = renderWithRemotionContext(
    wrapWithAudioContext(React.createElement(UniversalVideo, { ...propsBase, audio_only_export: true })),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 18 },
  );
  assert.ok(audioOnlyHtml.includes('data-mode="audio-only-export"'));
  // @remotion/media <Audio> returns null in Node SSR, while AudioRig's <Sequence> mounts cleanly inside AbsoluteFill
  assert.ok(
    audioOnlyHtml.includes("position:absolute"),
    "AudioRig must mount its audio <Sequence> layers cleanly inside bare AbsoluteFill",
  );
  assert.equal(audioOnlyHtml.includes('data-component="WorldCamera3D"'), false);
  assert.equal(audioOnlyHtml.includes('data-motion-blur-active="true"'), false);
  assert.equal(audioOnlyHtml.includes("plus-lighter"), false);
  assert.equal(audioOnlyHtml.includes('data-component="CinemaAtmosphere"'), false);
  assert.equal(audioOnlyHtml.includes('data-component="HeroKineticTypeStage"'), false);
  assert.equal(audioOnlyHtml.includes('data-layer="bottom-captions"'), false);
  assert.equal(audioOnlyHtml.includes("static_caption_scrim"), false);

  const uvSrc = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx"), "utf8");
  const audioOnlySection = uvSrc.match(/const AudioOnlyUniversalVideo[\s\S]*?\n\};/);
  assert.ok(audioOnlySection && audioOnlySection[0].includes("<AudioRig"), "AudioOnlyUniversalVideo must mount <AudioRig");

  const fullVisualHtml = renderWithRemotionContext(
    wrapWithAudioContext(React.createElement(UniversalVideo, { ...propsBase, audio_only_export: false })),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 120, frame: 18 },
  );
  assert.equal(fullVisualHtml.includes('data-mode="audio-only-export"'), false);
  assert.ok(fullVisualHtml.includes('data-component="WorldCamera3D"'));
  assert.ok(fullVisualHtml.includes('data-motion-blur-active="true"'));
  assert.ok(fullVisualHtml.includes('data-motion-blur-samples="6"'));
  assert.ok(fullVisualHtml.includes('data-component="CinemaAtmosphere"'));
  assert.ok(fullVisualHtml.includes('data-component="HeroKineticTypeStage"'));
});

test("Cinema P1 visual polish: centered cards (x in [40,1040]), seamless bottom scrim, clean SplitWipe copy & progressive VectorPrism", async () => {
  const m = await loadMotion();
  const s = await loadStages();
  const engine = await loadEngine();
  const { UniversalVideo } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href
  );
  const PlaybackRateProvider = remotion?.Internals?.PlaybackRateContext?.Provider;
  assert.ok(PlaybackRateProvider);

  // 1) Horizontal lock prevents lateral camera pan / skew from pushing cards past x < 50 or x > 1030
  for (let f = 0; f <= 90; f += 5) {
    const cam = m.computeWorldCameraState({
      globalFrame: f,
      fps: 30,
      beatIndex: 1,
      beatStartFrame: 0,
      beatDurationFrames: 90,
      carryTransition: "whip_rtl",
      prevCarryTransition: "whip_rtl",
      focalX: 0.25,
      focalY: 0.45,
      lockHorizontalCenter: true,
    });
    assert.equal(cam.camX, 0, `camX must be 0 when lockHorizontalCenter=true (frame ${f})`);
    assert.equal(cam.rotY, 0, `rotY must be 0 when lockHorizontalCenter=true (frame ${f})`);
    assert.ok(cam.scale <= 1.01, `scale=${cam.scale} exceeded safe centered ceiling`);
    const halfWidthAtMaxScale = 470 * cam.scale * (1400 / (1400 - Math.max(0, cam.camZ)));
    assert.ok(540 - halfWidthAtMaxScale >= 40, `Card left edge crossed x<40 at frame ${f}`);
    assert.ok(540 + halfWidthAtMaxScale <= 1040, `Card right edge crossed x>1040 at frame ${f}`);
  }

  // 2) HeroKineticTypeStage & SplitWipeCompareStage centered inside x in [40, 1040]
  const heroHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "لماذا نكرر أخطاء أجدادنا",
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/demo/s1.png",
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 30 },
  );
  assert.ok(heroHtml.includes("width:92%") && heroHtml.includes("max-width:940px") && heroHtml.includes("margin:0 auto"));

  const splitCleanHtml = renderWithRemotionContext(
    React.createElement(s.SplitWipeCompareStage, {
      comparisonData: { sideALabel: "الفخ", sideBLabel: "الحقيقة", positiveSide: "B" },
      fallbackText: "الأغلب يتبع العادة بينما القلة تصنع النظام",
      durationFrames: 90,
      mediaUrl: "assets/demo/s2.png",
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 30 },
  );
  assert.ok(splitCleanHtml.includes("width:92%") && splitCleanHtml.includes("max-width:940px") && splitCleanHtml.includes("margin:0 auto"));
  assert.equal(splitCleanHtml.includes("المسار المكلف"), false, "SplitWipe must NOT render 'المسار المكلف' filler subtitle");
  assert.equal(splitCleanHtml.includes("الخيار الأذكى"), false, "SplitWipe must NOT render 'الخيار الأذكى' filler subtitle");
  assert.equal(
    (splitCleanHtml.match(/>الفخ</g) || []).length,
    0,
    "SplitWipe must NEVER repeat 'الفخ' as the main headline",
  );

  // 3) VectorPrismStage differentiates active_index 0 -> 1 -> 2
  const prismNodes = [
    { id: "n1", label_ar: "الإشارة", icon_shape: "brain", x: 0.24, y: 0.34 },
    { id: "n2", label_ar: "الحاجز", icon_shape: "barrier", x: 0.52, y: 0.5 },
    { id: "n3", label_ar: "القرار", icon_shape: "shield", x: 0.78, y: 0.32 },
  ];
  const pHtml1 = renderWithRemotionContext(
    React.createElement(s.VectorPrismStage, { nodes: prismNodes, activeIndex: 1, durationFrames: 90 }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(pHtml1.includes('data-active-index="1"'));
  assert.ok(pHtml1.includes('data-prism-node="n1" data-prism-state="completed"'));
  assert.ok(pHtml1.includes('data-prism-node="n2" data-prism-state="active"'));
  assert.ok(pHtml1.includes('data-prism-node="n3" data-prism-state="locked"'));
  assert.ok(pHtml1.includes("opacity:0.55"));
  assert.ok(pHtml1.includes("opacity:0.16"));
  assert.ok(pHtml1.includes("dashed"));

  // 4) CollageBeatRenderer enables horizontal lock for programmatic UI stages
  const splitSlice = {
    id: "S-split",
    scene: {
      id: "S-split",
      display_text: "الأغلب يركض بينما القلة تبني",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s2.png",
      comparisonData: { sideALabel: "الأغلب يركض", sideBLabel: "القلة تبني", positiveSide: "B" },
    },
    sceneIndex: 1,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 90,
    durationFrames: 90,
    stageKind: "split_wipe",
    transitionKind: "whip_pan",
    shotSize: "close",
    accent: "gold",
    stationLabel: "المحطة 1",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: "assets/demo/s2.png",
    focalX: 0.25,
    focalY: 0.45,
  };
  const rendererHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: splitSlice,
      beatGlobalIndex: 1,
      sceneWords: [],
      fps: 30,
      motionBlurSamples: 1,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 10 },
  );
  assert.ok(rendererHtml.includes('data-horizontal-lock="true"'));

  // 5) UniversalVideo uses seamless bottom:0 gradient scrim on Shorts (no bottom:16% PNG seam), hidden on HeroKineticTypeStage
  const mkProps = (stageType) => ({
    slug: "scrim-test",
    platform: "tiktok",
    fps: 30,
    cinema_motion_blur_samples: 1,
    script: {
      slug: "scrim-test",
      platform: "tiktok",
      title: "اختبار التدرج",
      scenes: [
        {
          id: "Scene01",
          display_text: "الأغلب يركض بينما القلة تبني",
          displayText: "الأغلب يركض بينما القلة تبني",
          spokenText: "الأغلب يركض بينما القلة تبني",
          visual_mode: "editorial_scene_full",
          media_url: "assets/demo/s1.png",
          comparisonData: { sideALabel: "الأغلب يركض", sideBLabel: "القلة تبني", positiveSide: "B" },
          motion_spec: { stage_type: stageType },
        },
      ],
    },
    timings: {
      slug: "scrim-test",
      voice: "Orus",
      fps: 30,
      totalMs: 3000,
      audioDurationMs: 3000,
      loopTailFrames: 0,
      totalFrames: 90,
      usedFallbackTimings: false,
      seamlessLoop: true,
      scenes: [{ sceneId: "Scene01", startMs: 0, endMs: 3000, startFrame: 0, endFrame: 90, durationFrames: 90, wordCount: 5 }],
      words: [],
    },
  });
  const scrimOnHtml = renderWithRemotionContext(
    React.createElement(
      PlaybackRateProvider,
      { value: { playbackRate: 1, setPlaybackRate: () => {} } },
      React.createElement(UniversalVideo, mkProps("split_wipe")),
    ),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 15 },
  );
  assert.ok(scrimOnHtml.includes('data-layer="seamless-caption-scrim"'));
  assert.ok(scrimOnHtml.includes("bottom:0") && scrimOnHtml.includes("height:46%"));
  assert.equal(scrimOnHtml.includes("static_caption_scrim.png"), false);
  assert.equal(scrimOnHtml.includes("bottom:16%"), false);

  const scrimOffHtml = renderWithRemotionContext(
    React.createElement(
      PlaybackRateProvider,
      { value: { playbackRate: 1, setPlaybackRate: () => {} } },
      React.createElement(UniversalVideo, mkProps("hero_kinetic")),
    ),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 15 },
  );
  assert.equal(scrimOffHtml.includes('data-layer="seamless-caption-scrim"'), false);
});

test("Phase 2 DepthParallaxStage: overscan border-lock, edge-contact clamping, 4 depth-sorted layers & full-bleed B-roll lockout", async () => {
  const s = await loadStages();
  const engine = await loadEngine();
  const worldCam = await import(pathToFileURL(path.join(REPO_ROOT, "src/motion/WorldCamera3D.tsx")).href);

  const moves = [
    "dolly_in_orbit",
    "truck_right_reveal",
    "truck_left_reveal",
    "pedestal_rise",
    "rack_focus_push",
  ];
  const width = 1080;
  const height = 1920;

  for (const move of moves) {
    let peakSep = 0;
    for (let step = 0; step <= 20; step += 1) {
      const t = step / 20;
      const traj = s.computeParallaxCameraTrajectory(
        t,
        {
          ready: true,
          mode: "multiplane_3d",
          camera_move: move,
          touches_bottom: true,
          touches_top: false,
          touches_left: false,
          touches_right: false,
        },
        4.6,
        width,
        height,
      );
      // 1) Background edges NEVER expose black borders
      assert.ok(
        traj.bgBounds.left <= 0 &&
          traj.bgBounds.right >= width &&
          traj.bgBounds.top <= 0 &&
          traj.bgBounds.bottom >= height,
        `BG border leak on ${move} t=${t}: ${JSON.stringify(traj.bgBounds)}`,
      );
      // 2) When touches_bottom === true, foreground bottom edge NEVER floats above 1920
      assert.ok(
        traj.fgBounds.bottom >= height,
        `FG bottom detached on ${move} t=${t}: fgBottom=${traj.fgBounds.bottom}`,
      );
      const sep = Math.hypot(traj.dxFg - traj.dxBg, traj.dyFg - traj.dyBg);
      peakSep = Math.max(peakSep, sep);
    }
    // 3) Relative parallax shift between foreground and background is bold in [44px, 68px]
    assert.ok(
      peakSep >= 44 && peakSep <= 68,
      `Expected bold parallax separation in [44, 68]px on ${move}, got peakSep=${peakSep.toFixed(2)}px`,
    );
    // 4) True Z-axis dolly-zoom (FG pushes up while BG counter-scales down) & bounded micro-orbit
    const tr0 = s.computeParallaxCameraTrajectory(0.0, { camera_move: move, touches_bottom: true }, 3.0, width, height);
    const tr1 = s.computeParallaxCameraTrajectory(1.0, { camera_move: move, touches_bottom: true }, 3.0, width, height);
    assert.ok(tr1.scaleFg > tr0.scaleFg, `Expected FG dolly push-in on ${move}: ${tr0.scaleFg} -> ${tr1.scaleFg}`);
    assert.ok(tr1.scaleBg < tr0.scaleBg, `Expected BG counter-scale on ${move}: ${tr0.scaleBg} -> ${tr1.scaleBg}`);
    assert.ok(
      Math.abs(tr0.rotateYFg) <= 2.0 && Math.abs(tr1.rotateYFg) <= 2.0 && Math.abs(tr0.rotateXFg) <= 1.2 && Math.abs(tr1.rotateXFg) <= 1.2,
      `Perspective orbit exceeded safe bounds on ${move}`,
    );
    assert.equal(tr0.perspectivePx, 1400);
    if (move === "rack_focus_push") {
      assert.ok(tr0.bgBlurPx >= 0.7 && tr1.bgBlurPx <= 4.8 && tr0.fgBlurPx > tr1.fgBlurPx);
    } else {
      assert.ok(tr0.bgBlurPx >= 3.0 && tr1.bgBlurPx <= 4.8, `Expected bgBlurPx in [3.0..4.8] on ${move}: ${tr0.bgBlurPx}..${tr1.bgBlurPx}`);
    }
  }

  // Test top/left/right edge clamping as well
  for (const edge of ["touches_top", "touches_left", "touches_right"]) {
    const tr = s.computeParallaxCameraTrajectory(0.0, { camera_move: "truck_right_reveal", [edge]: true }, 3.0, width, height);
    if (edge === "touches_top") assert.ok(tr.fgBounds.top <= 0);
    if (edge === "touches_left") assert.ok(tr.fgBounds.left <= 0);
    if (edge === "touches_right") assert.ok(tr.fgBounds.right >= width);
  }

  // Verify 4 depth-sorted layers render in exact back->front DOM order with zero WebGL/Three.js
  const stageSrc = fs.readFileSync(path.join(REPO_ROOT, "src/stages/DepthParallaxStage.tsx"), "utf8");
  const stageCodeOnly = stageSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n\r]*/g, "");
  assert.equal(/\bwebgl2?\b|three\.js|@remotion\/three/i.test(stageCodeOnly), false, "DepthParallaxStage must NOT use WebGL/Three.js");
  const d3Html = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: {
        ready: true,
        mode: "multiplane_3d",
        fg_url: "assets/demo/Scene01_fg.png",
        bg_inpaint_url: "assets/demo/Scene01_bg_inpaint.jpg",
        fg_cx: 0.52,
        fg_cy: 0.48,
        touches_bottom: true,
        camera_move: "rack_focus_push",
      },
      durationFrames: 138,
      accent: "gold",
      seedKey: "test-d3",
    }),
    { width, height, fps: 30, durationInFrames: 138, frame: 36 },
  );
  const idxBg = d3Html.indexOf('data-depth-layer="far-bg"');
  const idxMid = d3Html.indexOf('data-depth-layer="mid-atmosphere"');
  const idxFg = d3Html.indexOf('data-depth-layer="hero-fg"');
  const idxNear = d3Html.indexOf('data-depth-layer="near-atmosphere"');
  assert.ok(idxBg > 0 && idxBg < idxMid && idxMid < idxFg && idxFg < idxNear, "Layers must be depth-sorted BG -> Mid -> FG -> Near");
  assert.equal((d3Html.match(/data-mote-plane="mid"/g) || []).length, 12, "Expected 12 mid-plane dust motes");
  assert.equal((d3Html.match(/data-mote-plane="near"/g) || []).length, 4, "Expected 4 near-plane dust motes");
  assert.ok(d3Html.includes("perspective(1400px)"), "DepthParallaxStage must apply perspective(1400px) micro-orbit");
  const glowMatch = d3Html.match(/data-glow-opacity="([0-9.]+)"/);
  assert.ok(glowMatch && Number(glowMatch[1]) >= 0.24 && Number(glowMatch[1]) <= 0.34, "Volumetric mid-plane glow must stay in 0.24..0.34");

  // Verify CollageBeatRenderer mounts DepthParallaxStage when depth_3d.ready === true on Shorts
  const sliceD3 = {
    id: "Scene01-b0",
    scene: {
      id: "Scene01",
      display_text: "العقل يتوقف قبل الخطر الحقيقي",
      displayText: "العقل يتوقف قبل الخطر الحقيقي",
      spokenText: "العقل يتوقف قبل الخطر الحقيقي",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/Scene01.png",
      depth_3d: {
        ready: true,
        mode: "multiplane_3d",
        fg_url: "assets/demo/Scene01_fg.png",
        bg_inpaint_url: "assets/demo/Scene01_bg_inpaint.jpg",
        touches_bottom: true,
        camera_move: "truck_right_reveal",
      },
    },
    sceneIndex: 0,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 90,
    durationFrames: 90,
    stageKind: "cutout_prop",
    transitionKind: "cut",
    shotSize: "wide",
    accent: "gold",
    stationLabel: "المحطة 1: الفخ",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: "assets/demo/Scene01.png",
    isEditorialSceneFull: true,
    depth3d: {
      ready: true,
      mode: "multiplane_3d",
      fg_url: "assets/demo/Scene01_fg.png",
      bg_inpaint_url: "assets/demo/Scene01_bg_inpaint.jpg",
      touches_bottom: true,
      camera_move: "truck_right_reveal",
    },
  };
  const mountedD3Html = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: sliceD3,
      beatGlobalIndex: 0,
      sceneWords: [],
      fps: 30,
      motionBlurSamples: 1,
    }),
    { width, height, fps: 30, durationInFrames: 90, frame: 24 },
  );
  assert.ok(mountedD3Html.includes('data-depth-3d="true"'));
  assert.ok(mountedD3Html.includes('data-component="DepthParallaxStage"'));

  // Verify WorldCamera3D full-bleed overscan lock zeroes 3D tilt & keeps scale >= 1.04
  const wcState = worldCam.computeWorldCameraState({
    globalFrame: 12,
    fps: 30,
    beatIndex: 1,
    beatStartFrame: 0,
    beatDurationFrames: 90,
    carryTransition: "dive_push",
    prevCarryTransition: "dive_push",
    lockFullBleedOverscan: true,
  });
  assert.equal(wcState.rotX, 0);
  assert.equal(wcState.rotY, 0);
  assert.equal(wcState.rotZ, 0);
  assert.ok(wcState.camZ >= 0);
  assert.ok(wcState.scale >= 1.04);

  // Verify BrollCollageStage on vertical Shorts enforces 100% full-bleed objectFit:cover with ZERO tilted frame
  const PlaybackRateProvider = remotion?.Internals?.PlaybackRateContext?.Provider;
  assert.ok(PlaybackRateProvider, "PlaybackRateContext.Provider required");
  const brollVerticalHtml = renderWithRemotionContext(
    React.createElement(
      PlaybackRateProvider,
      { value: { playbackRate: 1, setPlaybackRate: () => {} } },
      React.createElement(engine.BrollCollageStage, {
        videoUrl: "assets/demo/clip.mp4",
        fallbackMediaUrl: "assets/demo/clip_thumb.jpg",
        framed: true, // even if caller tries to pass framed=true on vertical Short!
        durationFrames: 90,
      }),
    ),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(brollVerticalHtml.includes('data-full-bleed="true"'));
  assert.equal(brollVerticalHtml.includes("rotate(-0.9deg)"), false, "BrollCollageStage must NEVER tilt 16:9 box on Shorts");
  assert.ok(brollVerticalHtml.includes("object-fit:cover"));

  // Verify ALL Short <Video> / <OffthreadVideo> source paths enforce full-bleed absolute cover (no 16:9 letterbox shrink on _cut1)
  const brollSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/shared/collage/collage-engine/stages/BrollCollageStage.tsx"),
    "utf8",
  );
  assert.ok(brollSrc.includes('objectFit="cover"'), "BrollCollageStage <Video> MUST pass top-level objectFit='cover' prop (Remotion overrides style.objectFit!)");
  assert.ok(/<Video[\s\S]*?position:\s*"absolute"[\s\S]*?inset:\s*0/.test(brollSrc), "BrollCollageStage <Video> must use position:absolute inset:0");
  const livingSrc = fs.readFileSync(path.join(REPO_ROOT, "src/motion/LivingCanvas.tsx"), "utf8");
  assert.ok(/<OffthreadVideo[\s\S]*?position:\s*"absolute"[\s\S]*?inset:\s*0[\s\S]*?objectFit:\s*"cover"/.test(livingSrc));

  // Verify VectorPrismStage highlights ALL displayed nodes (including node 03 on standalone & legacy 2-beat/3-node runs!)
  const prismEndHtml = renderWithRemotionContext(
    React.createElement(s.VectorPrismStage, {
      nodes: [
        { id: "n1", label_ar: "الأولى", icon_shape: "brain", x: 0.3, y: 0.25 },
        { id: "n2", label_ar: "الثانية", icon_shape: "barrier", x: 0.7, y: 0.5 },
        { id: "n3", label_ar: "الثالثة", icon_shape: "shield", x: 0.3, y: 0.75 },
      ],
      activeIndex: 1,
      activeIndexEnd: 2,
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 75 },
  );
  assert.ok(prismEndHtml.includes('data-active-index="2"'), "VectorPrismStage must spotlight final card 03 before exit");
  const legacyShortVp = engine.buildCollageBeatTimeline(
    [
      {
        id: "Scene04",
        displayText: "الخطوة الأولى",
        spokenText: "الخطوة الأولى",
        motion_spec: {
          stage_type: "vector_prism",
          active_index: 0,
          nodes: [
            { id: "n1", label_ar: "الأولى", icon_shape: "brain", x: 0.3, y: 0.25 },
            { id: "n2", label_ar: "الثانية", icon_shape: "barrier", x: 0.7, y: 0.5 },
            { id: "n3", label_ar: "الثالثة", icon_shape: "shield", x: 0.3, y: 0.75 },
          ],
        },
      },
      {
        id: "Scene05",
        displayText: "الخطوة الثانية",
        spokenText: "الخطوة الثانية",
        motion_spec: {
          stage_type: "vector_prism",
          active_index: 1,
          nodes: [
            { id: "n1", label_ar: "الأولى", icon_shape: "brain", x: 0.3, y: 0.25 },
            { id: "n2", label_ar: "الثانية", icon_shape: "barrier", x: 0.7, y: 0.5 },
            { id: "n3", label_ar: "الثالثة", icon_shape: "shield", x: 0.3, y: 0.75 },
          ],
        },
      },
    ],
    {
      scenes: [
        { sceneId: "Scene04", startMs: 0, endMs: 2500, startFrame: 0, endFrame: 75, durationFrames: 75, wordCount: 2 },
        { sceneId: "Scene05", startMs: 2500, endMs: 5000, startFrame: 75, endFrame: 150, durationFrames: 75, wordCount: 2 },
      ],
    },
    30,
    150,
    { isVertical: true },
  );
  assert.equal(legacyShortVp[1].motionSpec?.active_index_end, 2, "Legacy 2-beat/3-node VectorPrism run must sweep to node 03");

  // Verify calculateUniversalMetadata hard-locks stale 1066f timings down to actual 31.425s voice + 6f hold = 949f
  const { calculateUniversalMetadata } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href);
  const lockedMeta = await calculateUniversalMetadata({
    props: {
      slug: "nonexistent-stale-tail-slug",
      platform: "tiktok",
      fps: 30,
      seamless_loop: true,
      script: { slug: "stale", platform: "tiktok", title: "اختبار", scenes: [{ id: "Scene01", displayText: "اختبار", spokenText: "اختبار" }] },
      timings: {
        slug: "stale",
        voice: "Orus",
        fps: 30,
        totalMs: 35533,
        audioDurationMs: 31425,
        loopTailFrames: 0,
        totalFrames: 1066,
        usedFallbackTimings: false,
        seamlessLoop: true,
        scenes: [],
        words: [],
      },
    },
    defaultProps: {},
    abortSignal: new AbortController().signal,
    compositionId: "AtharFactoryVideo",
    isRendering: false,
  });
  assert.equal(lockedMeta.durationInFrames, 948, "Stale 1066f timings MUST lock strictly to ceil(31.425 * 30) + 5 = 948f");
});

test("Phase 2 Max: CinemaTransitions whip-zoom/light-leak (cards never shift) & SplitWipe strict RED=✕ / GOLD=✓ polarity", async () => {
  const m = await loadMotion();
  const s = await loadStages();
  const engine = await loadEngine();

  // 1) Whip-zoom active on non-beat-0 visual/3D beats (first 5f & last 4f); beat 0 skips entry whip so frame 0 stays sharp!
  const wHookEntry = m.computeWhipZoomTransform({ localFrame: 0, durationFrames: 90, beatIndex: 0, enabled: true });
  assert.equal(wHookEntry.active, false, "Beat 0 must NOT apply entry whip-zoom hiding frame 0");

  const wEntry = m.computeWhipZoomTransform({ localFrame: 0, durationFrames: 90, beatIndex: 1, enabled: true, entryMomentum: "pan_right" });
  assert.equal(wEntry.active, true);
  assert.equal(wEntry.phase, "entry");
  assert.ok(Math.abs(wEntry.scale - 1.07) < 0.001);
  assert.equal(wEntry.translateX, 24);

  const wMid = m.computeWhipZoomTransform({ localFrame: 45, durationFrames: 90, beatIndex: 1, enabled: true });
  assert.equal(wMid.active, false);
  assert.equal(wMid.translateX, 0);
  assert.equal(wMid.scale, 1);

  const wExit = m.computeWhipZoomTransform({ localFrame: 89, durationFrames: 90, beatIndex: 1, enabled: true });
  assert.equal(wExit.active, true);
  assert.equal(wExit.phase, "exit");
  assert.ok(Math.abs(wExit.scale - 1.07) < 0.001);

  const wCardDisabled = m.computeWhipZoomTransform({ localFrame: 0, durationFrames: 90, beatIndex: 1, enabled: false });
  assert.equal(wCardDisabled.active, false);
  assert.equal(wCardDisabled.translateX, 0);
  assert.equal(wCardDisabled.scale, 1);

  // CollageBeatRenderer MUST enable whip-zoom on 3D/visual shots and DISABLE it on programmatic text cards
  const baseSlice = {
    id: "S-trans",
    scene: { id: "S-trans", display_text: "تجربة الانتقال السينمائي", visual_mode: "editorial_scene_full", media_url: "assets/demo/s1.png" },
    sceneIndex: 1,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 90,
    durationFrames: 90,
    transitionKind: "cut",
    shotSize: "wide",
    accent: "gold",
    stationLabel: "المحطة 1",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: "assets/demo/s1.png",
    isEditorialSceneFull: true,
  };
  const visualHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: { ...baseSlice, stageKind: "cutout_prop" },
      beatGlobalIndex: 1,
      sceneWords: [],
      fps: 30,
      motionBlurSamples: 1,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 0 },
  );
  assert.ok(visualHtml.includes('data-component="WhipZoomTransition"'));
  assert.ok(visualHtml.includes('data-whip-active="true"'));

  const cardHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: { ...baseSlice, stageKind: "hero_kinetic" },
      beatGlobalIndex: 1,
      sceneWords: [],
      fps: 30,
      motionBlurSamples: 1,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 0 },
  );
  assert.equal(cardHtml.includes('data-component="WhipZoomTransition"'), false, "Programmatic text cards must NEVER shift via whip-zoom");

  // 2) Warm anamorphic light-leak (7 frames, peak 0.34, mixBlendMode: screen, zero flat white flash)
  const leakSlices = [
    { startFrame: 0, stageKind: "hero_kinetic", transitionKind: "cut" },
    { startFrame: 60, stageKind: "cutout_prop", transitionKind: "cut" },
    { startFrame: 120, stageKind: "cutout_prop", transitionKind: "cut" },
  ];
  const lkState = m.computeAnamorphicLightLeakState(60, leakSlices);
  assert.equal(lkState.active, true);
  assert.ok(Math.abs(lkState.opacity - 0.34) < 0.001);
  assert.equal(m.computeAnamorphicLightLeakState(56, leakSlices).active, false);
  assert.equal(m.computeAnamorphicLightLeakState(64, leakSlices).active, false);
  const lkHtml = renderWithRemotionContext(
    React.createElement(m.AnamorphicLightLeakOverlay, { slices: leakSlices }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 180, frame: 60 },
  );
  assert.ok(lkHtml.includes('data-component="AnamorphicLightLeakOverlay"'));
  assert.ok(lkHtml.includes("mix-blend-mode:screen"));
  assert.ok(lkHtml.includes("#F2C94C") && lkHtml.includes("230, 126, 34"));

  // 3) SplitWipeCompareStage unbreakable polarity: RED panel ALWAYS ✕, GOLD panel ALWAYS ✓
  const splitInvertedHtml = renderWithRemotionContext(
    React.createElement(s.SplitWipeCompareStage, {
      comparisonData: {
        sideALabel: "العادة التلقائية ×",
        sideAText: "تسرق انتباهك",
        sideBLabel: "الوعي البطيء ✓",
        sideBText: "يحمي قرارك",
        positiveSide: "A", // intentionally inverted!
      },
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 25 },
  );
  const redSplitIdx = splitInvertedHtml.indexOf("#3D1419");
  const goldSplitIdx = splitInvertedHtml.indexOf("#332810");
  assert.ok(redSplitIdx > 0 && goldSplitIdx > redSplitIdx);
  const redSlice = splitInvertedHtml.slice(redSplitIdx, goldSplitIdx);
  const goldSlice = splitInvertedHtml.slice(goldSplitIdx);
  assert.ok(redSlice.includes("✕"), "RED panel MUST display ✕");
  assert.equal(redSlice.includes("✓"), false, "RED panel must NEVER display ✓");
  assert.ok(redSlice.includes("العادة التلقائية"));
  assert.ok(goldSlice.includes("✓"), "GOLD panel MUST display ✓");
  assert.equal(goldSlice.includes("✕") || goldSlice.includes("×"), false, "GOLD panel must NEVER display ✕/×");
  assert.ok(goldSlice.includes("الوعي البطيء"));
});

test("Phase 2.5 Master Edit: Text-Behind-Subject, Micro-Impulse, Steadicam, Borderless Hook, Vox RTL Highlighter, WordSyncedCaptions & Cinema Audio Envelope", async () => {
  const s = await loadStages();
  const { WordSyncedCaptions, chunkWordSyncedCaptions } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/components/WordSyncedCaptions.tsx")).href
  );
  const {
    computeCinemaMusicEnvelope,
    CINEMA_VOICE_VOLUME,
  } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx")).href);

  // 1) Text-Behind-Subject 3-gate check & z-order (strictly AFTER far-bg, strictly BEFORE hero-fg)
  const cleanMeta = {
    ready: true,
    mode: "multiplane_3d",
    fg_url: "assets/ep/S1_fg.png",
    bg_inpaint_url: "assets/ep/S1_bg.jpg",
    fg_coverage: 0.30,
    fg_top_y: 0.32,
    fg_upper_band_coverage: 0.14,
    camera_move: "dolly_in_orbit",
  };
  const blockedMeta = { ...cleanMeta, fg_top_y: 0.09, fg_upper_band_coverage: 0.52 };
  assert.equal(s.passesTextBehindSubjectGates(cleanMeta), true);
  assert.equal(s.passesTextBehindSubjectGates(blockedMeta), false);

  const d3BehindHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: cleanMeta,
      durationFrames: 90,
      textBehindSubject: { text: "40%", accent_gold: true },
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  const idxBg = d3BehindHtml.indexOf('data-depth-layer="far-bg"');
  const idxTxt = d3BehindHtml.indexOf('data-depth-layer="text-behind-subject"');
  const idxFg = d3BehindHtml.indexOf('data-depth-layer="hero-fg"');
  assert.ok(idxBg > 0 && idxTxt > idxBg && idxFg > idxTxt, "Text-Behind-Subject MUST sit strictly between far-bg and hero-fg");

  const d3BlockedHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: blockedMeta,
      durationFrames: 90,
      textBehindSubject: { text: "40%", accent_gold: true },
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  assert.equal(d3BlockedHtml.includes('data-depth-layer="text-behind-subject"'), false);

  // 2) Smooth 4-frame eased Micro-Impulse Push (+4.5%..+6.0% outward ONLY, 8-frame settle, zero 1-frame snap)
  const impCue = [{ frame: 30, strength: 1.0 }];
  const i0 = s.computeMicroImpulsePush(30, impCue);
  const i2 = s.computeMicroImpulsePush(32, impCue);
  const i4 = s.computeMicroImpulsePush(34, impCue);
  const i8 = s.computeMicroImpulsePush(38, impCue);
  const i14 = s.computeMicroImpulsePush(44, impCue);
  assert.equal(i0.scaleDelta, 0);
  assert.ok(i2.scaleDelta > 0 && i2.scaleDelta < i4.scaleDelta);
  assert.ok(i4.scaleDelta >= 0.045 && i4.scaleDelta <= 0.0601);
  assert.ok(i8.scaleDelta > 0 && i8.scaleDelta < i4.scaleDelta);
  assert.equal(i14.scaleDelta, 0);
  assert.ok(Math.abs(i4.offsetY) <= 2.0);

  // 3) EditorialSceneStage Steadicam drift with overscan scale >= 1.09 and bounded dx/dy/roll
  for (let f = 0; f < 90; f += 5) {
    const dr = s.computeSteadicamDrift({ localFrame: f, durationFrames: 90, fps: 30, seedKey: "sc-test" });
    assert.ok(dr.scale >= 1.09, `Steadicam scale=${dr.scale} must be >= 1.09`);
    assert.ok(Math.abs(dr.dx) <= 9.01);
    assert.ok(Math.abs(dr.dy) <= 7.01);
    assert.ok(Math.abs(dr.rollDeg) <= 0.421);
  }
  const edHtml = renderWithRemotionContext(
    React.createElement(s.EditorialSceneStage, { mediaUrl: "assets/demo/s1.png", durationFrames: 90 }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(edHtml.includes('data-component="EditorialSceneStage"'));

  // 4) HeroKineticTypeStage borderless on Shorts, opacity=1 at frame 0, +7% BG punch around 1.2-1.6s
  const heroF0 = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "لماذا يسرق هاتفك تركيزك",
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/demo/s1.png",
      isOpeningHook: true,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 0 },
  );
  const heroPostPunch = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "لماذا يسرق هاتفك تركيزك",
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/demo/s1.png",
      isOpeningHook: true,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 52 },
  );
  assert.ok(heroF0.includes('data-borderless="true"'));
  assert.equal(heroF0.includes("#1F2633"), false, "Short HeroKineticTypeStage must NOT render opaque gray #1F2633 box");
  assert.ok(heroF0.includes('data-layer="radial-spotlight-scrim"'));
  const scale0 = Number((heroF0.match(/data-bg-scale="([0-9.]+)"/) || [])[1]);
  const scalePunch = Number((heroPostPunch.match(/data-bg-scale="([0-9.]+)"/) || [])[1]);
  assert.ok(scalePunch - scale0 >= 0.08, `Expected +7% BG re-frame punch, got ${scale0} -> ${scalePunch}`);

  // 5) EvidenceHighlighterStage pure HTML dir="rtl", zero <svg><text>, sequential right-to-left scaleX
  const progEarly = s.computeSequentialHighlighterProgress(12, 90, 2);
  const progLate = s.computeSequentialHighlighterProgress(70, 90, 2);
  assert.ok(progEarly[0] > 0 && progEarly[1] === 0, "Line 2 must wait until line 1 finishes sweeping");
  assert.ok(progLate[0] === 1 && progLate[1] > 0.5);
  const evHtml = renderWithRemotionContext(
    React.createElement(s.EvidenceHighlighterStage, {
      lines: ["القاعدة الذهبية واضحة", "توقف قبل أول خطأ"],
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(evHtml.includes('data-component="EvidenceHighlighterStage"'));
  assert.ok(evHtml.includes('dir="rtl"'));
  assert.equal(/<text\b/i.test(evHtml), false);
  assert.ok(evHtml.includes("transform-origin:right center"));
  assert.ok(evHtml.includes("scaleX("));

  // 6) WordSyncedCaptions: 2-4 word whole-word RTL chunks at bottom:24%, maxWidth:86%, scale(1.06) without fontSize shift
  const capWords = [
    { word: "لماذا", startFrame: 0, endFrame: 12 },
    { word: "يسرق", startFrame: 13, endFrame: 25 },
    { word: "هاتفك", startFrame: 26, endFrame: 38 },
    { word: "تركيزك", startFrame: 39, endFrame: 50 },
    { word: "كل", startFrame: 51, endFrame: 60 },
    { word: "صباح؟", startFrame: 61, endFrame: 75 },
  ];
  const capChunks = chunkWordSyncedCaptions(capWords, 30);
  assert.ok(capChunks.every((c) => c.words.length >= 2 && c.words.length <= 4));
  const capHtml = renderWithRemotionContext(
    React.createElement(WordSyncedCaptions, { globalWords: capWords }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  assert.ok(capHtml.includes('data-component="WordSyncedCaptions"'));
  assert.ok(capHtml.includes("bottom:24%"));
  assert.ok(capHtml.includes("max-width:86%"));
  assert.ok(capHtml.includes("scale(1.06)"));
  assert.ok(capHtml.includes("#F2C94C") && capHtml.includes("#F4F1EA"));
  const fsMatches = [...capHtml.matchAll(/font-size:(\d+)px/g)].map((x) => x[1]);
  assert.equal(new Set(fsMatches).size, 1, "Active word must NOT alter fontSize (zero jitter/reflow)");

  // 7) computeCinemaMusicEnvelope: ducks during speech (0.10), swells in >=0.28s pauses (0.22), 0.00 in Silence Drop
  assert.equal(CINEMA_VOICE_VOLUME, 0.94);
  const envWords = [
    { startFrame: 10, endFrame: 30 },
    { startFrame: 55, endFrame: 85 }, // 25-frame pause = 0.83s >= 0.28s
    { startFrame: 100, endFrame: 140 },
  ];
  const dropWin = { start_frame: 90, end_frame: 98, riser_start_frame: 36 };
  const volSpeech = computeCinemaMusicEnvelope(20, 30, envWords, 150, dropWin);
  const volPause = computeCinemaMusicEnvelope(42, 30, envWords, 150, dropWin);
  const volDrop = computeCinemaMusicEnvelope(93, 30, envWords, 150, dropWin);
  assert.ok(volSpeech <= 0.12, `Expected ducked speech gain <= 0.12, got ${volSpeech}`);
  assert.ok(volPause >= 0.19, `Expected breathing pause gain >= 0.19, got ${volPause}`);
  assert.equal(volDrop, 0, "Silence Drop MUST mute music to exact 0.00");
});

test("Phase 3 BlenderHeroStage: full-bleed cover muted, zero WebGL, upper safe zone & DepthParallaxStage fallback", async () => {
  const s = await loadStages();
  const engine = await loadEngine();
  const PlaybackRateProvider = remotion?.Internals?.PlaybackRateContext?.Provider;
  assert.ok(PlaybackRateProvider, "PlaybackRateContext.Provider required");
  const wrapVideoCtx = (el) =>
    React.createElement(
      PlaybackRateProvider,
      { value: { playbackRate: 1, setPlaybackRate: () => {} } },
      el,
    );

  // 1) Ready blender_3d renders full-bleed <Video muted objectFit="cover"> with upper safe super-tag
  const readyHtml = renderWithRemotionContext(
    wrapVideoCtx(
      React.createElement(s.BlenderHeroStage, {
        blenderMeta: {
          enabled: true,
          ready: true,
          archetype: "obsidian_hourglass",
          video_url: "assets/demo/Scene03_blender3d.mp4",
        },
        depthMeta: {
          ready: true,
          mode: "multiplane_3d",
          fg_url: "assets/demo/s3_fg.png",
          bg_inpaint_url: "assets/demo/s3_bg.jpg",
        },
        fallbackMediaUrl: "assets/demo/s3.png",
        durationFrames: 90,
        superTag: "فخ الوقت",
      }),
    ),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(readyHtml.includes('data-component="BlenderHeroStage"'));
  assert.ok(readyHtml.includes('data-archetype="obsidian_hourglass"'));
  assert.ok(readyHtml.includes('data-full-bleed="true"'));
  assert.ok(readyHtml.includes('data-object-fit="cover"'));
  assert.ok(readyHtml.includes('object-fit:cover'));
  assert.ok(readyHtml.includes('data-safe-zone="upper-12-22pct"'));
  assert.equal(/bottom:24%/.test(readyHtml), false, "Upper super-tag must stay clear of bottom:24% captions");
  assert.equal(/\bwebgl2?\b|from\s+["']three["']|@remotion\/three|\bthree\.js\b|<text\b/i.test(readyHtml), false);

  // 2) Fallback when blender_3d.ready === false -> DepthParallaxStage automatically!
  const fallbackHtml = renderWithRemotionContext(
    React.createElement(s.BlenderHeroStage, {
      blenderMeta: { enabled: true, ready: false, archetype: "obsidian_hourglass", video_url: null },
      depthMeta: {
        ready: true,
        mode: "multiplane_3d",
        fg_url: "assets/demo/s3_fg.png",
        bg_inpaint_url: "assets/demo/s3_bg.jpg",
      },
      fallbackMediaUrl: "assets/demo/s3.png",
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(fallbackHtml.includes('data-component="DepthParallaxStage"'));
  assert.equal(fallbackHtml.includes('data-component="BlenderHeroStage"'), false);

  // 3) CollageBeatRenderer routes blender_3d.ready === true to BlenderHeroStage (priority over DepthParallaxStage!)
  const readySlice = {
    id: "Scene03-b0",
    scene: {
      id: "Scene03",
      display_text: "الوقت ينفد سريعاً",
      visual_mode: "editorial_scene_full",
      media_url: "assets/demo/s3.png",
      blender_3d: {
        enabled: true,
        ready: true,
        archetype: "labyrinth_vault_door",
        seed: 12,
        accent_palette: "obsidian_gold",
        camera_style: "portal_advance",
        duration_frames: 90,
        video_url: "assets/demo/Scene03_blender3d.mp4",
      },
      depth_3d: {
        ready: true,
        mode: "multiplane_3d",
        fg_url: "assets/demo/s3_fg.png",
        bg_inpaint_url: "assets/demo/s3_bg.jpg",
      },
    },
    sceneIndex: 2,
    beatIndex: 0,
    startFrame: 0,
    endFrame: 90,
    durationFrames: 90,
    stageKind: "blender_hero",
    transitionKind: "cut",
    shotSize: "medium",
    accent: "gold",
    stationLabel: "المحطة 2",
    highlightWords: [],
    stampText: null,
    cutoutUrl: null,
    bgBlurUrl: null,
    videoUrl: null,
    mediaUrl: "assets/demo/s3.png",
    isEditorialSceneFull: true,
    blender3d: {
      enabled: true,
      ready: true,
      archetype: "labyrinth_vault_door",
      seed: 12,
      accent_palette: "obsidian_gold",
      camera_style: "portal_advance",
      duration_frames: 90,
      video_url: "assets/demo/Scene03_blender3d.mp4",
    },
    depth3d: {
      ready: true,
      mode: "multiplane_3d",
      fg_url: "assets/demo/s3_fg.png",
      bg_inpaint_url: "assets/demo/s3_bg.jpg",
    },
  };
  const routedReadyHtml = renderWithRemotionContext(
    wrapVideoCtx(
      React.createElement(engine.CollageBeatRenderer, {
        slice: readySlice,
        beatGlobalIndex: 2,
        sceneWords: [],
        fps: 30,
      }),
    ),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  assert.ok(routedReadyHtml.includes('data-component="BlenderHeroStage"'));
  assert.ok(routedReadyHtml.includes('data-blender-3d="true"'));

  // 4) CollageBeatRenderer routes blender_3d.ready === false cleanly to DepthParallaxStage
  const fallbackSlice = {
    ...readySlice,
    stageKind: "cutout_prop",
    blender3d: undefined,
  };
  const routedFallbackHtml = renderWithRemotionContext(
    React.createElement(engine.CollageBeatRenderer, {
      slice: fallbackSlice,
      beatGlobalIndex: 2,
      sceneWords: [],
      fps: 30,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 18 },
  );
  assert.ok(routedFallbackHtml.includes('data-component="DepthParallaxStage"'));
  assert.equal(routedFallbackHtml.includes('data-blender-3d="true"'), false);

  // 5) palette.selectCollageStageKind respects blender_3d.ready === true priority
  assert.equal(engine.selectCollageStageKind(readySlice.scene, 2, 0), "blender_hero");
  const notReadyScene = { ...readySlice.scene, blender_3d: { ...readySlice.scene.blender_3d, ready: false, video_url: null } };
  assert.equal(engine.selectCollageStageKind(notReadyScene, 2, 0), "cutout_prop");
});

test("Final Surgical Hardening: pre-blurred bokeh bg, silhouette-anchored Text-Behind-Subject, no empty (), & HeroKinetic brightness", async () => {
  const s = await loadStages();

  // 1) DepthParallaxStage uses bg_inpaint_bokeh_url with ZERO runtime CSS blur on non-rack_focus_push moves
  const bokehMeta = {
    ready: true,
    mode: "multiplane_3d",
    fg_url: "assets/ep/S1_fg.png",
    bg_inpaint_url: "assets/ep/S1_bg_inpaint.jpg",
    bg_inpaint_bokeh_url: "assets/ep/S1_bg_inpaint_bokeh.jpg",
    fg_coverage: 0.30,
    fg_top_y: 0.49,
    fg_upper_band_coverage: 0.12,
    camera_move: "dolly_in_orbit",
  };
  const staticBokehHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: bokehMeta,
      durationFrames: 90,
      textBehindSubject: { text: "40%", accent_gold: true },
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(staticBokehHtml.includes('data-bg-preblurred="true"'));
  assert.ok(staticBokehHtml.includes("S1_bg_inpaint_bokeh.jpg"));
  const farBgTag = staticBokehHtml.match(/<div[^>]*data-depth-layer="far-bg"[^>]*>/i)?.[0] || "";
  assert.equal(/filter:\s*blur\(/i.test(farBgTag), false, "Static-bokeh move must NOT run CSS filter: blur()");

  // rack_focus_push MUST keep animated CSS filter: blur(...) and crisp bg_inpaint_url
  const rackHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: { ...bokehMeta, camera_move: "rack_focus_push" },
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(rackHtml.includes('data-bg-preblurred="false"'));
  assert.ok(rackHtml.includes("S1_bg_inpaint.jpg"));
  const rackBgTag = rackHtml.match(/<div[^>]*data-depth-layer="far-bg"[^>]*>/i)?.[0] || "";
  assert.ok(/filter:\s*blur\(/i.test(rackBgTag), "rack_focus_push MUST preserve animated CSS blur");

  // 2) Silhouette-anchored Text-Behind-Subject: top = clamp(14, 44, 49 - 9) = 40%, padding: 0 72px, dynamic font scaling
  assert.ok(staticBokehHtml.includes('data-anchor-top-pct="40"'));
  assert.ok(staticBokehHtml.includes("top:40%"));
  assert.ok(staticBokehHtml.includes("padding:0 72px"));
  assert.ok(staticBokehHtml.includes('data-font-size="148"'));

  const medTextHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: { ...bokehMeta, fg_top_y: 0.58 },
      durationFrames: 90,
      textBehindSubject: { text: "فخ التردد", accent_gold: false },
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(medTextHtml.includes('data-anchor-top-pct="44"')); // clamp(14, 44, 58 - 9) = 44
  assert.ok(medTextHtml.includes('data-font-size="106"')); // 5..10 chars -> 106px

  const longTextHtml = renderWithRemotionContext(
    React.createElement(s.DepthParallaxStage, {
      depthMeta: bokehMeta,
      durationFrames: 90,
      textBehindSubject: { text: "قبل أن تطلق", accent_gold: false },
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 20 },
  );
  assert.ok(longTextHtml.includes('data-font-size="82"')); // 11..16 chars -> 82px

  // 3) SplitWipeCompareStage NEVER renders empty ()
  const splitNoParensHtml = renderWithRemotionContext(
    React.createElement(s.SplitWipeCompareStage, {
      comparisonData: {
        sideALabel: "الفخ (✕)",
        sideAText: "التردد الدائم ()",
        sideBLabel: "الحقيقة (✓)",
        sideBText: "الفعل السريع ( )",
        left_sub: "()",
        right_sub: "(✓)",
        positiveSide: "B",
      },
      durationFrames: 90,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 25 },
  );
  assert.equal(/\(\s*\)/.test(splitNoParensHtml.replace(/<[^>]+>/g, " ")), false, "SplitWipeCompareStage must NEVER render empty ()");

  // 4) HeroKineticTypeStage preserves visible background brightness (>= 0.58) & localized 58% scrim
  const heroHtml = renderWithRemotionContext(
    React.createElement(s.HeroKineticTypeStage, {
      displayText: "اضرب نقطة الضعف",
      sceneStartFrame: 0,
      durationFrames: 90,
      mediaUrl: "assets/ep/S1.png",
      isOpeningHook: true,
    }),
    { width: 1080, height: 1920, fps: 30, durationInFrames: 90, frame: 10 },
  );
  const brightMatch = heroHtml.match(/brightness\(([0-9.]+)\)/);
  assert.ok(brightMatch && Number(brightMatch[1]) >= 0.58, `HeroKinetic bg brightness must be >= 0.58, got ${brightMatch?.[1]}`);
  assert.ok(heroHtml.includes("58%"), "HeroKinetic localized radial scrim must fade to transparent at 58%");
});
