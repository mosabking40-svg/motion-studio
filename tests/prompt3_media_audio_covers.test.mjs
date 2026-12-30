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
  { width = 1280, height = 720, fps = 30, durationInFrames = 1, frame = 0 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "RemotionContextProvider required");

  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "prompt3-test",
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
      frame: { "prompt3-test": frame },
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
      frameRef: { current: { "prompt3-test": frame } },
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

ensureTsxHooks();

test("Prompt 3: All 8 public/audio WAV stems and Foley files exist and are valid RIFF WAV", () => {
  const required = [
    "mood_mystery.wav",
    "mood_tension.wav",
    "mood_resolution.wav",
    "sfx_sub_hit.wav",
    "sfx_paper.wav",
    "sfx_marker.wav",
    "sfx_stamp.wav",
    "sfx_whoosh.wav",
  ];
  for (const name of required) {
    const fp = path.join(REPO_ROOT, "public", "audio", name);
    assert.ok(fs.existsSync(fp), `Missing required audio file: public/audio/${name}`);
    const stat = fs.statSync(fp);
    assert.ok(stat.size > 4096, `Audio file suspiciously small: ${name} (${stat.size}B)`);
    const hdr = fs.readFileSync(fp).subarray(0, 12);
    assert.equal(hdr.subarray(0, 4).toString("ascii"), "RIFF", `${name} must start with RIFF`);
    assert.equal(hdr.subarray(8, 12).toString("ascii"), "WAVE", `${name} must be WAVE format`);
  }
});

test("Prompt 3: AudioRig strict volume=0 pre-drop, 3-mood crossfade, ducking & Foley trigger_sec sync", async () => {
  const {
    resolveMusicDropFrame,
    computeUnderscoreVolumeAtFrame,
    computeMoodWeights,
    computeWordSpeakingFactor,
    collectMotionBeatFoleyCues,
  } = await import(pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx")).href);

  const fps = 60;
  const musicDropSec = 2.4;
  const dropFrame = resolveMusicDropFrame(musicDropSec, fps);
  assert.equal(dropFrame, 144, "2.4s @ 60fps must drop at exact frame 144");

  // 1. STRICT volume === 0 for EVERY frame from 0 to dropFrame - 1
  for (let f = 0; f < dropFrame; f += 1) {
    const vol = computeUnderscoreVolumeAtFrame({
      frame: f,
      fps,
      durationInFrames: 1800,
      dropFrame,
      speakingFactor: f % 2 === 0 ? 1 : 0,
      isVertical: false,
      isSeamlessLoop: false,
      outroFadeFrames: 60,
    });
    assert.equal(vol, 0, `Underscore MUST be strict 0 before music_drop_sec (frame=${f}, got=${vol})`);
  }

  // 2. Drops in sharply right at exact reveal frame (144)
  const dropVolSpeaking = computeUnderscoreVolumeAtFrame({
    frame: dropFrame,
    fps,
    durationInFrames: 1800,
    dropFrame,
    speakingFactor: 1,
    isVertical: false,
    isSeamlessLoop: false,
    outroFadeFrames: 60,
  });
  const postDropPauseVol = computeUnderscoreVolumeAtFrame({
    frame: dropFrame + 20,
    fps,
    durationInFrames: 1800,
    dropFrame,
    speakingFactor: 0,
    isVertical: false,
    isSeamlessLoop: false,
    outroFadeFrames: 60,
  });
  assert.ok(dropVolSpeaking >= 0.075 && dropVolSpeaking <= 0.125, `Active speech ducking must sit in -22..-18dB (got ${dropVolSpeaking})`);
  assert.ok(postDropPauseVol > dropVolSpeaking, "Underscore must swell gently during breathing pauses");

  // 3. Word-level speaking activity check from Prompt 1 wordTimingsManifest
  const words = [{ word: "انهار", scene_id: "Scene01", start: 3.0, end: 3.5, start_ms: 3000, end_ms: 3500 }];
  assert.equal(computeWordSpeakingFactor(195, fps, words), 1, "Mid-word frame must duck");
  assert.equal(computeWordSpeakingFactor(400, fps, words), 0, "Long pause frame must release duck");

  // 4. YouTube 16:9 3-mood progression (Ch 1-2 mystery -> Ch 3 tension -> Ch 4-5 resolution)
  const ytScenes = [
    { id: "S1", chapterNumber: 1 },
    { id: "S2", chapterNumber: 2 },
    { id: "S3", chapterNumber: 3 },
    { id: "S4", chapterNumber: 4 },
    { id: "S5", chapterNumber: 5 },
  ];
  const ytTimings = [
    { sceneId: "S1", startFrame: 0, endFrame: 360 },
    { sceneId: "S2", startFrame: 360, endFrame: 720 },
    { sceneId: "S3", startFrame: 720, endFrame: 1200 },
    { sceneId: "S4", startFrame: 1200, endFrame: 1560 },
    { sceneId: "S5", startFrame: 1560, endFrame: 1800 },
  ];
  const wCh1 = computeMoodWeights({ frame: 200, durationInFrames: 1800, fps, dropFrame, isVertical: false, scenes: ytScenes, sceneTimings: ytTimings });
  const wCh3 = computeMoodWeights({ frame: 960, durationInFrames: 1800, fps, dropFrame, isVertical: false, scenes: ytScenes, sceneTimings: ytTimings });
  const wCh5 = computeMoodWeights({ frame: 1700, durationInFrames: 1800, fps, dropFrame, isVertical: false, scenes: ytScenes, sceneTimings: ytTimings });
  assert.ok(wCh1.mystery > 0.9, `Expected mystery dominant in Ch 1-2, got ${JSON.stringify(wCh1)}`);
  assert.ok(wCh3.tension > 0.9, `Expected tension dominant in Ch 3, got ${JSON.stringify(wCh3)}`);
  assert.ok(wCh5.resolution > 0.9, `Expected resolution dominant in Ch 4-5, got ${JSON.stringify(wCh5)}`);
  assert.equal(
    computeMoodWeights({ frame: 100, durationInFrames: 1800, fps, dropFrame, isVertical: false }).mystery,
    0,
    "Mood weights must be 0 before music_drop_sec",
  );

  // 5. TikTok 9:16 drops straight into tension + slight resolution lift on final line
  const ttStart = computeMoodWeights({ frame: 200, durationInFrames: 1800, fps, dropFrame, isVertical: true });
  const ttEnd = computeMoodWeights({ frame: 1760, durationInFrames: 1800, fps, dropFrame, isVertical: true });
  assert.equal(ttStart.tension, 1, "TikTok must drop straight into dark tension underscore");
  assert.ok(ttEnd.resolution > 0.25, "TikTok final knockout line must gain subtle emotional lift");

  // 6. Word-synced Foley cues align strictly to beat.trigger_sec & music_drop_sec
  const foleyScenes = [
    {
      id: "Scene01",
      displayText: "في 1634 باع تاجر منزله ثم انهار السوق",
      emotion: "tension",
      silence_intro: true,
      motion_beats: [
        { beat_id: "b1", visual_mode: "kinetic_counter", trigger_word: "1634", trigger_sec: 2.6, visual_payload: { from_value: 5000, to_value: 100, unit: "فلورين", polarity: "negative" } },
        { beat_id: "b2", visual_mode: "crash_curve", trigger_word: "انهار", trigger_sec: 4.2, visual_payload: { points: [{ label: "1636", value: 100 }, { label: "1637", value: 5 }] } },
      ],
    },
    {
      id: "Scene02",
      displayText: "وثيقة هارلم تؤكد المزاد الصامت",
      template: "document_highlighter",
      transition: "whip_pan",
      emotion: "tension",
      motion_beats: [
        { beat_id: "b3", visual_mode: "flying_documents", trigger_word: "وثيقة", trigger_sec: 6.5, visual_payload: { documents: [{ title: "عقد هارلم" }] } },
        { beat_id: "b4", visual_mode: "marker_highlight", trigger_word: "المزاد", trigger_sec: 8.0, visual_payload: { excerpt: "المزاد الصامت", highlight_words: ["المزاد"] } },
        { beat_id: "b5", visual_mode: "animated_scale", trigger_word: "الصامت", trigger_sec: 9.5, visual_payload: { left_side: { label: "منزل", weight: 80 }, right_side: { label: "بصلة", weight: 20 } } },
      ],
    },
  ];
  const foleyTimings = {
    scenes: [
      { sceneId: "Scene01", startFrame: 0, endFrame: 360, durationFrames: 360, startMs: 0, endMs: 6000, wordCount: 8 },
      { sceneId: "Scene02", startFrame: 360, endFrame: 720, durationFrames: 360, startMs: 6000, endMs: 12000, wordCount: 5 },
    ],
  };
  const cues = collectMotionBeatFoleyCues({ scenes: foleyScenes, timings: foleyTimings, fps, musicDropSec });
  assert.ok(cues.some((c) => c.cue === "sfx_sub_hit" && c.from === 144 && c.reason === "music_drop_sec"));
  assert.ok(cues.some((c) => c.cue === "sfx_paper" && c.from === Math.round(6.5 * fps) && c.reason === "flying_documents"));
  assert.ok(cues.some((c) => c.cue === "sfx_stamp" && c.from === Math.round(6.5 * fps) + Math.round(0.4 * fps) && c.reason === "flying_documents_stamp_slam"));
  assert.ok(cues.some((c) => c.cue === "sfx_marker" && c.from === Math.round(8.0 * fps) && c.reason === "marker_highlight"));
  assert.ok(cues.some((c) => c.cue === "sfx_whoosh" && c.from === 360 - 5 && c.reason === "whip_pan_pre_roll"));
  // Verify impact/stamp/ping SFX hits enforce >= 4.5s cooldown
  const gatedImpactCues = cues
    .filter((c) => ["sfx_sub_hit", "sub_impact", "sfx_stamp", "stamp_slam", "ping", "chime-gold", "bass-boom"].includes(c.cue))
    .sort((a, b) => a.from - b.from);
  for (let i = 1; i < gatedImpactCues.length; i += 1) {
    assert.ok((gatedImpactCues[i].from - gatedImpactCues[i - 1].from) / fps >= 4.5);
  }
});

test("Prompt 3: Test & Compare 3-Thumbnail Generator (A/B/C @ 1280x720) & TikTok Cover — zero clutter", async () => {
  const { ThumbnailA, ThumbnailB, ThumbnailC, CoverPoster, calculateThumbnailMetadata } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/CoverPoster.tsx")).href
  );

  const testScript = {
    slug: "tulip-mania-1637",
    platform: "youtube",
    theme: "power",
    file_number: 26,
    title: "كيف باع تاجر بيته مقابل بصلة في 1634؟",
    test_and_compare_concepts: [
      {
        angle_type: "paradox_number_shock",
        title: "كيف باع تاجر بيته مقابل بصلة في 1634؟",
        thumbnail_hook: "ملف #26 صفر في فبراير",
        numeric_cue: "£1 vs $1.3B",
        accent_tone: "red",
      },
      {
        angle_type: "personal_social_provocation",
        title: "لماذا تشتري ما لا تحتاجه؟",
        thumbnail_hook: "فخ الغيرة الصامت",
        numeric_cue: "1634",
        accent_tone: "gold",
      },
      {
        angle_type: "hidden_mechanism_mystery",
        title: "ما الخدعة التي فجّرت أكبر فقاعة؟",
        thumbnail_hook: "مزاد الصمت القاتل",
        numeric_cue: "1637",
        accent_tone: "gold",
      },
    ],
    scenes: [
      { id: "Scene01", displayText: "في 1634 باع تاجر بيته", emotion: "tension", sfxCue: "bass_impact" },
    ],
  };

  const variants = [
    { id: "A", Comp: ThumbnailA, archetype: "hero-right-hook", outName: "cover_a" },
    { id: "B", Comp: ThumbnailB, archetype: "split-contrast", outName: "cover_b" },
    { id: "C", Comp: ThumbnailC, archetype: "spotlight-archival", outName: "cover_c" },
  ];

  for (const v of variants) {
    const meta = await calculateThumbnailMetadata({
      props: { slug: testScript.slug, platform: "youtube", variant: v.id, script: testScript },
      defaultProps: {},
      abortSignal: new AbortController().signal,
      compositionId: `Thumbnail${v.id}`,
      isRendering: false,
    });
    assert.equal(meta.width, 1280);
    assert.equal(meta.height, 720);
    assert.equal(meta.defaultOutName, v.outName);

    const html = renderWithRemotionContext(
      React.createElement(v.Comp, { slug: testScript.slug, platform: "youtube", script: testScript }),
      { width: 1280, height: 720, fps: 30, durationInFrames: 1, frame: 0 },
    );
    assert.ok(html.includes(`data-thumbnail-variant="${v.id}"`), `Variant ${v.id} marker missing`);
    assert.ok(html.includes(`data-layout-archetype="${v.archetype}"`), `Variant ${v.id} archetype mismatch`);
    assert.ok(html.includes('data-safe-zone-bottom-right="clear"'), `Variant ${v.id} missing clear timestamp safe zone`);
    assert.ok(html.includes('data-timestamp-clearance="180x70"'), `Variant ${v.id} missing 180x70 clearance`);
    assert.ok(html.includes('data-element="giant-arabic-hook"'), `Variant ${v.id} missing giant Arabic hook`);
    assert.ok(html.includes('data-shock-word="true"'), `Variant ${v.id} missing shock word highlight`);
    assert.ok(html.includes("font-weight:900"), `Variant ${v.id} hook must use font-weight 900`);
    assert.ok(html.includes("unicode-bidi:isolate"), `Variant ${v.id} numeric cue must be bidi-isolated`);
    assert.equal(/ملف\s*#?\d*|ملف\s*أثر/i.test(html), false, `Variant ${v.id} leaked banned ملف #XX clutter`);
    assert.equal(/#26/.test(html), false, `Variant ${v.id} leaked arbitrary #26 badge`);
    assert.ok(/font-size:1(1[5-9]|2\d|3\d|40)px/.test(html), `Variant ${v.id} hook font size must be 115-140px`);
    assert.ok(html.includes("#F5C451") || html.includes("#E04F33"), `Variant ${v.id} must pop with #F5C451 or #E04F33`);
  }

  // TikTok 9:16 cover has zero ملف #XX clutter & zero arrows
  const tiktokHtml = renderWithRemotionContext(
    React.createElement(CoverPoster, { slug: testScript.slug, platform: "tiktok", script: testScript }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 1, frame: 0 },
  );
  assert.ok(tiktokHtml.includes('data-thumbnail-layout="tiktok-high-ctr-fullbleed"'));
  assert.equal(/ملف\s*#?\d*|ملف\s*أثر/i.test(tiktokHtml), false, "TikTok cover leaked ملف #XX clutter");
  assert.equal(/<svg/i.test(tiktokHtml), false, "TikTok cover must have zero meaningless arrow SVGs");
});

test("Prompt 3: Determinism, LivingCanvas/MotionBeatStage B-roll wiring, Root registration & esbuild clean", async () => {
  const randToken = ["Math", "random"].join(".");
  for (const rel of [
    "src/shared/collage/AudioRig.tsx",
    "src/shared/collage/CoverPoster.tsx",
    "src/motion/LivingCanvas.tsx",
    "src/motion/MotionBeatStage.tsx",
  ]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.equal(src.includes(randToken), false, `Forbidden ${randToken} in ${rel}`);
    assert.equal(/\btransition\s*:/.test(src), false, `Forbidden CSS transition in ${rel}`);
    assert.equal(/\banimation\s*:/.test(src), false, `Forbidden CSS animation in ${rel}`);
  }

  const livingSrc = fs.readFileSync(path.join(REPO_ROOT, "src/motion/LivingCanvas.tsx"), "utf8");
  assert.ok(livingSrc.includes("<OffthreadVideo") && livingSrc.includes("muted"));

  const stageSrc = fs.readFileSync(path.join(REPO_ROOT, "src/motion/MotionBeatStage.tsx"), "utf8");
  assert.ok(stageSrc.includes("video_url") && stageSrc.includes("broll_url") && stageSrc.includes("focal_point"));

  const uvSrc = fs.readFileSync(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx"), "utf8");
  assert.ok(uvSrc.includes("musicDropSec={effectiveMusicDropSec}"));
  assert.ok(uvSrc.includes("wordTimingsManifest={wordTimingsManifest}"));

  const rootSrc = fs.readFileSync(path.join(REPO_ROOT, "src/Root.tsx"), "utf8");
  assert.match(rootSrc, /id="ThumbnailA"/);
  assert.match(rootSrc, /id="ThumbnailB"/);
  assert.match(rootSrc, /id="ThumbnailC"/);

  const bundle = await esbuild.build({
    entryPoints: [
      path.join(REPO_ROOT, "src/Root.tsx"),
      path.join(REPO_ROOT, "src/shared/collage/AudioRig.tsx"),
      path.join(REPO_ROOT, "src/shared/collage/CoverPoster.tsx"),
    ],
    outdir: path.join(REPO_ROOT, ".cache", "prompt3-esbuild-check"),
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    external: ["react", "react-dom", "react/*", "remotion", "@remotion/*"],
  });
  assert.equal(bundle.errors.length, 0);
  assert.equal(bundle.outputFiles.length, 3);
});
