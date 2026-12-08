import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as esbuild from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as remotion from "remotion";

import {
  GLOBAL_BLOCKLIST_TERMS,
  WIKIMEDIA_TIMEOUT_MS,
  analyzeHexMood,
  batchRerankScenesWithGeminiVision,
  filterAndDeduplicateCandidates,
  lookupWikimediaArchivalPerson,
  resolveEpisodeVisualMedia,
} from "../scripts/visual-media-matcher.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const TINY_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48,
  0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeThumbResponse() {
  return new Response(TINY_JPEG_BYTES, {
    status: 200,
    headers: { "Content-Type": "image/jpeg" },
  });
}

async function bundleTsModuleForTest(entryRelPath) {
  const cacheRoot = path.join(REPO_ROOT, "node_modules", ".cache");
  fs.mkdirSync(cacheRoot, { recursive: true });
  const outDir = fs.mkdtempSync(path.join(cacheRoot, "athar-vm-test-"));
  const outFile = path.join(outDir, "bundle.mjs");
  await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, entryRelPath)],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react-dom", "remotion"],
    logLevel: "silent",
  });
  const mod = await import(pathToFileURL(outFile).href);
  return {
    mod,
    cleanup: () => fs.rmSync(outDir, { recursive: true, force: true }),
  };
}

function renderRemotionElement(element) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(Provider, "remotion.Internals.RemotionContextProvider should exist");
  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "visual-matcher-test",
      width: 1080,
      height: 1920,
      fps: 30,
      durationInFrames: 90,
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
      frame: { "visual-matcher-test": 20 },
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
      frameRef: { current: { "visual-matcher-test": 20 } },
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
      subscribe: () => () => {},
      getSnapshot: () => null,
    },
  };
  return renderToStaticMarkup(React.createElement(Provider, { contexts }, element));
}

test("1. Zero-CPU hex luminance/saturation mood gate, blocklists, and episode deduplication", () => {
  const brightWhite = analyzeHexMood("#FFFFFF");
  assert.equal(brightWhite.valid, true);
  assert.equal(brightWhite.isBrightWhite, true);
  assert.equal(brightWhite.rejected, true);
  assert.equal(brightWhite.reason, "mood_bright_white");

  const nearWhite = analyzeHexMood("#F7F8FA");
  assert.equal(nearWhite.rejected, true);

  const loudNeonCyan = analyzeHexMood("#00FFFF");
  assert.equal(loudNeonCyan.isLoudNeon, true);
  assert.equal(loudNeonCyan.rejected, true);
  assert.equal(loudNeonCyan.reason, "mood_loud_neon");

  const darkMoody = analyzeHexMood("#141820");
  assert.equal(darkMoody.rejected, false);
  assert.equal(darkMoody.darkMoodBonus, 1.5);

  const usedIds = new Set(["unsplash:already-used"]);
  const blocklistSample = GLOBAL_BLOCKLIST_TERMS.map((term, i) => ({
    id: `unsplash:blk_${i}`,
    fullUrl: `https://images.unsplash.com/blk_${i}`,
    thumbUrl: `https://images.unsplash.com/blk_${i}?w=320`,
    color: "#1B1F26",
    alt_description: `dramatic ${term} photo`,
  }));

  const mixedCandidates = [
    ...blocklistSample,
    {
      id: "unsplash:already-used",
      fullUrl: "https://images.unsplash.com/used",
      color: "#1B1F26",
      alt_description: "dark mahogany office desk",
    },
    {
      id: "unsplash:ep-forbidden",
      fullUrl: "https://images.unsplash.com/forbidden",
      color: "#1B1F26",
      alt_description: "vintage typewriter on wooden table",
    },
    {
      id: "unsplash:bright-bg",
      fullUrl: "https://images.unsplash.com/white",
      color: "#F9FAFB",
      alt_description: "minimalist studio desk shadow",
    },
    {
      id: "unsplash:false-positive-check",
      fullUrl: "https://images.unsplash.com/clean1",
      color: "#141820",
      alt_description: "serious researcher reviewing archival dossier in education hall",
      slug: "archival-dossier-researcher",
      tags: [{ title: "dossier" }],
    },
  ];

  const { accepted, rejected } = filterAndDeduplicateCandidates(mixedCandidates, {
    usedIds,
    forbiddenMotifs: ["typewriter"],
  });

  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].id, "unsplash:false-positive-check");
  assert.equal(rejected.length, GLOBAL_BLOCKLIST_TERMS.length + 3);
});

test("2. Wikimedia 4s timeout fails open immediately to Unsplash without stalling", async () => {
  assert.equal(WIKIMEDIA_TIMEOUT_MS, 4000);

  let unsplashOrientObserved = "";
  let unsplashPerPageObserved = "";

  const fakeFetch = async (url, init = {}) => {
    const parsed = new URL(url);
    if (parsed.hostname === "commons.wikimedia.org") {
      // Simulate hanging Wikimedia endpoint that aborts when AbortController triggers
      return await new Promise((_resolve, reject) => {
        const abortHandler = () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (init.signal?.aborted) return abortHandler();
        init.signal?.addEventListener("abort", abortHandler, { once: true });
      });
    }
    if (parsed.hostname === "api.unsplash.com") {
      unsplashOrientObserved = parsed.searchParams.get("orientation") || "";
      unsplashPerPageObserved = parsed.searchParams.get("per_page") || "";
      return makeJsonResponse({
        results: [
          {
            id: "milgram-fallback-1",
            width: 1200,
            height: 1800,
            color: "#1C1E22",
            alt_description: "serious university professor in dark lecture laboratory",
            urls: {
              raw: "https://images.unsplash.com/photo-milgram",
              regular: "https://images.unsplash.com/photo-milgram?w=1080",
            },
          },
        ],
      });
    }
    if (parsed.hostname === "images.unsplash.com") {
      return makeThumbResponse();
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  // Direct timeout unit check (fast 60ms timeout budget verifying fail-open behavior)
  const started = Date.now();
  const wikiDirect = await lookupWikimediaArchivalPerson("Stanley Milgram", {
    fetchImpl: fakeFetch,
    timeoutMs: 60,
  });
  const elapsed = Date.now() - started;
  assert.equal(wikiDirect.ok, false);
  assert.equal(wikiDirect.reason, "wikimedia_timeout_fail_open");
  assert.deepEqual(wikiDirect.candidates, []);
  assert.ok(elapsed < 500, `Expected fast fail-open, took ${elapsed}ms`);

  // End-to-end episode resolution fails open from Wikimedia to Unsplash portrait
  const epRes = await resolveEpisodeVisualMedia({
    scenes: [
      {
        id: "Scene01",
        visual_mode: "archival_person",
        entity_name: "Stanley Milgram",
        image_query: "psychology laboratory experiment desk",
        narration: "في تجربة ستانلي ميلغرام الشهيرة",
      },
      {
        id: "Scene02",
        template: "book_reveal",
        visual_mode: "graphic_only",
        narration: "غلاف الكتاب",
      },
    ],
    episodeVisualWorld: {
      setting: "dimly lit university psychology lab",
      concrete_motifs: ["laboratory desk", "brass dial", "observation glass"],
      forbidden_motifs: ["flowers"],
    },
    unsplashKey: "mock-unsplash-key",
    geminiKey: "",
    orientation: "portrait",
    isShort: true,
    wikimediaTimeoutMs: 60,
    fetchImpl: fakeFetch,
  });

  assert.equal(unsplashOrientObserved, "portrait");
  assert.equal(unsplashPerPageObserved, "8");
  assert.equal(epRes.decisions[0].wikimediaFallbackToUnsplash, true);
  assert.equal(epRes.decisions[0].candidate?.source, "unsplash");
  assert.equal(epRes.decisions[0].mediaUrl, "https://images.unsplash.com/photo-milgram?w=1080");
  assert.equal(epRes.decisions[1].effectiveVisualMode, "graphic_only");
  assert.equal(epRes.decisions[1].mediaUrl, null);
});

test("3. Batched Vision reranker uses <=12 thumbs/call, rejects distracting text, returns focalPoint & falls back on 503", async () => {
  const visionInlineCounts = [];
  const requestedThumbUrls = [];

  const mockFetchVisionSuccess = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "images.unsplash.com") {
      requestedThumbUrls.push(url);
      return makeThumbResponse();
    }
    if (u.hostname === "generativelanguage.googleapis.com") {
      const body = JSON.parse(init.body);
      const parts = body.contents[0].parts;
      const inlineCount = parts.filter((p) => Boolean(p.inline_data)).length;
      visionInlineCounts.push(inlineCount);
      assert.ok(inlineCount <= 12, `Expected <= 12 thumbnails per batch, got ${inlineCount}`);
      const allLabelsText = parts.map((p) => p.text || "").join("\n");
      assert.ok(allLabelsText.includes("[S0_C0]"));
      assert.ok(allLabelsText.includes("[S1_C0]"));

      return makeJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    results: [
                      {
                        scene_index: 0,
                        best_candidate_index: 0,
                        relevance_score: 9,
                        has_distracting_text: true, // Must be rejected!
                        focal_point: { x: 40, y: 30 },
                      },
                      {
                        scene_index: 1,
                        best_candidate_index: 0,
                        relevance_score: 9,
                        has_distracting_text: false,
                        focal_point: { x: 76, y: 24 },
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const rerankRes = await batchRerankScenesWithGeminiVision(
    [
      {
        sceneIndex: 0,
        scene: { image_query: "open English book page desk", narration: "نص مشتت" },
        candidates: [
          {
            id: "c0",
            thumbUrl: "https://images.unsplash.com/p0?w=320",
            fullUrl: "https://images.unsplash.com/p0",
            color: "#1A1B1E",
            alt_description: "open English book pages",
          },
        ],
      },
      {
        sceneIndex: 1,
        scene: { image_query: "serious executive office portrait shadow", narration: "مدير تنفيذي" },
        candidates: [
          {
            id: "c1",
            thumbUrl: "https://images.unsplash.com/p1?w=320",
            fullUrl: "https://images.unsplash.com/p1",
            color: "#15171B",
            alt_description: "serious executive portrait in dark office",
          },
        ],
      },
    ],
    "mock-gemini-key",
    {
      episodeVisualWorld: { setting: "dark executive negotiation room", concrete_motifs: ["executive"] },
      fetchImpl: mockFetchVisionSuccess,
    },
  );

  assert.equal(rerankRes.stats.visionCalls, 1);
  assert.deepEqual(visionInlineCounts, [2]);
  assert.ok(requestedThumbUrls.every((u) => u.includes("w=320")));
  // Scene 0 candidate rejected due to distracting text
  assert.equal(rerankRes.results[0].hasDistractingText, true);
  assert.equal(rerankRes.results[0].candidate, null);
  assert.equal(rerankRes.results[0].relevanceScore, 0);
  // Scene 1 candidate accepted with exact focal point
  assert.equal(rerankRes.results[1].hasDistractingText, false);
  assert.equal(rerankRes.results[1].candidate?.id, "c1");
  assert.deepEqual(rerankRes.results[1].focalPoint, { x: 76, y: 24 });

  // Verify chunking strictly caps <=12 thumbnails per call when >12 candidates exist
  const chunkCounts = [];
  const bigFetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "images.unsplash.com") return makeThumbResponse();
    if (u.hostname === "generativelanguage.googleapis.com") {
      const body = JSON.parse(init.body);
      chunkCounts.push(body.contents[0].parts.filter((p) => Boolean(p.inline_data)).length);
      return makeJsonResponse({}, 503); // Also exercise HTTP 503 deterministic fallback!
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const manyScenes = Array.from({ length: 5 }, (_, sIdx) => ({
    sceneIndex: sIdx,
    scene: { image_query: "executive mahogany desk shadow", narration: "مشهد" },
    candidates: Array.from({ length: 4 }, (_, cIdx) => ({
      id: `s${sIdx}_c${cIdx}`,
      thumbUrl: `https://images.unsplash.com/s${sIdx}c${cIdx}?w=320`,
      fullUrl: `https://images.unsplash.com/s${sIdx}c${cIdx}`,
      color: cIdx === 2 ? "#111317" : "#999999",
      alt_description: cIdx === 2 ? "executive mahogany desk lamp dark room" : "generic hallway",
    })),
  }));

  const fallbackOut = await batchRerankScenesWithGeminiVision(manyScenes, "mock-gemini-key", {
    episodeVisualWorld: { setting: "dark executive office", concrete_motifs: ["mahogany desk", "lamp"] },
    fetchImpl: bigFetch,
  });

  // 5 scenes * 4 = 20 candidates -> strictly packed into 2 batches: [12, 8] (<= 12 each)
  assert.deepEqual(chunkCounts, [12, 8]);
  assert.equal(fallbackOut.stats.fallbackBatches, 2);
  assert.equal(fallbackOut.results[0].source, "deterministic_fallback");
  // Best lexical + dark mood candidate (index 2) wins cleanly!
  assert.equal(fallbackOut.results[0].bestCandidateIndex, 2);
});

test("4. >=50% Photo Floor guard promotes score>=5 clean photos before graphic_only downgrade, never text/blocklisted", async () => {
  const unsplashHits = (prefix) => ({
    results: [
      {
        id: `${prefix}_1`,
        width: 1080,
        height: 1920,
        color: "#16181D",
        alt_description: `${prefix} dark executive scene`,
        urls: { raw: `https://images.unsplash.com/${prefix}_1`, regular: `https://images.unsplash.com/${prefix}_1?w=1080` },
      },
    ],
  });

  const scenes = [
    { id: "Scene01", visual_mode: "photo", image_query: "dark executive portrait" },
    { id: "Scene02", visual_mode: "graphic_only" },
    { id: "Scene03", visual_mode: "photo", image_query: "wooden conference table" },
    { id: "Scene04", visual_mode: "photo", image_query: "brass fountain pen shadow" },
    { id: "Scene05", visual_mode: "photo", image_query: "notebook page closeup" },
    { id: "Scene06", visual_mode: "graphic_only" },
  ];
  // 6 total scenes -> 50% floor = 3 photos!

  let visionCalls = 0;
  const floorFetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "api.unsplash.com") {
      const q = u.searchParams.get("query") || "photo";
      const key = q.split(" ")[0];
      return makeJsonResponse(unsplashHits(key));
    }
    if (u.hostname === "images.unsplash.com") return makeThumbResponse();
    if (u.hostname === "generativelanguage.googleapis.com") {
      visionCalls += 1;
      return makeJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    results: [
                      // Scene 0 (score 8 >= 7): immediate accept (1/6)
                      { scene_index: 0, best_candidate_index: 0, relevance_score: 8, has_distracting_text: false, focal_point: { x: 50, y: 24 } },
                      // Scene 2 (score 6): eligible for floor promotion
                      { scene_index: 2, best_candidate_index: 0, relevance_score: 6, has_distracting_text: false, focal_point: { x: 45, y: 50 } },
                      // Scene 3 (score 5): eligible for floor promotion to reach 3/6 = 50%
                      { scene_index: 3, best_candidate_index: 0, relevance_score: 5, has_distracting_text: false, focal_point: { x: 52, y: 48 } },
                      // Scene 4 (has_distracting_text=true): MUST NEVER be accepted even for floor!
                      { scene_index: 4, best_candidate_index: 0, relevance_score: 9, has_distracting_text: true, focal_point: { x: 50, y: 50 } },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const out = await resolveEpisodeVisualMedia({
    scenes,
    episodeVisualWorld: { setting: "dark executive negotiation room", concrete_motifs: ["desk"] },
    unsplashKey: "u-key",
    geminiKey: "g-key",
    orientation: "portrait",
    isShort: true,
    fetchImpl: floorFetch,
  });

  // Entire 6-scene Short finished in ONE single Gemini Vision call!
  assert.equal(visionCalls, 1);
  assert.equal(out.stats.acceptedPhotos, 3);
  assert.ok(out.stats.photoCoverageRatio >= 0.5);
  assert.ok(out.decisions[0].mediaUrl);
  assert.equal(out.decisions[2].floorPromoted, true);
  assert.ok(out.decisions[2].mediaUrl);
  assert.equal(out.decisions[3].floorPromoted, true);
  assert.ok(out.decisions[3].mediaUrl);
  // Cluttered text scene was strictly rejected & downgraded cleanly to graphic_only
  assert.equal(out.decisions[4].mediaUrl, null);
  assert.equal(out.decisions[4].effectiveVisualMode, "graphic_only");
  assert.equal(out.decisions[4].downgradeReason, "rejected_distracting_text");
});

test("5. Zero boilerplate copy in Track-A payloads and focalPoint -> objectPosition SSR check (preserving 50% 22% default)", async () => {
  const { mod: adapterMod, cleanup: cleanAdapter } = await bundleTsModuleForTest(
    "src/visual_engine/verticalRtlAdapter.ts",
  );
  const { mod: authMod, cleanup: cleanAuth } = await bundleTsModuleForTest(
    "src/visual_engine/authorityPrimitives.tsx",
  );

  try {
    const scenes = [
      {
        id: "Scene01",
        template: "hook",
        displayText: "لماذا يخسر المفاوض الهادئ حين يرفع صوته فجأة",
        hookHeadline: "خطأ التفاوض الصامت",
        focalPoint: { x: 82, y: 24 },
      },
      {
        id: "Scene02",
        template: "comparison",
        displayText: "الاندفاع العاطفي يكشف أوراقك، بينما التوقف الذكي يربك الخصم.",
        comparisonData: {
          sideALabel: "",
          sideAText: "",
          sideBLabel: "",
          sideBText: "",
        },
      },
      {
        id: "Scene03",
        template: "stat_timeline",
        displayText: "ثلاث ثوانٍ من الصمت تبدل مسار الاجتماع بالكامل",
        secondaryText: "مدة الصمت الحاسمة في الجلسة",
        statData: { value: 3, suffix: " ثوان" },
      },
    ];

    const enriched = adapterMod.enrichTrackAVisualScenes(scenes, {
      allowSceneSplits: false,
      direction: "rtl",
    });
    const serialized = JSON.stringify(enriched);

    const bannedBoilerplate = [
      "مؤشر الخطر الصامت",
      "القرار غير المعلن",
      "نقطة الانكسار الأولى",
      "ملف التشريح السلوكي",
      "البند الثالث يكشف الحقيقة الصامتة",
      "الوهم الشائع",
      "الحقيقة الخفية",
      "انطباع سريع",
      "آلية إدراكية مثبتة",
      "مؤشر الأثر السلوكي",
      "رد الفعل المعتاد",
      "الأسلوب الحاسم",
    ];
    for (const phrase of bannedBoilerplate) {
      assert.equal(serialized.includes(phrase), false, `Found banned boilerplate: ${phrase}`);
    }

    assert.deepEqual(enriched[0].visual_payload.focalPoint, { x: 82, y: 24 });

    // SSR check for SelectiveDesaturationMedia: custom focalPoint vs clamp vs default 50% 22%
    const customHtml = renderRemotionElement(
      React.createElement(authMod.SelectiveDesaturationMedia, {
        mediaUrl: "https://example.com/executive.jpg",
        focalPoint: { x: 82, y: 24 },
        alt: "Executive",
        direction: "rtl",
      }),
    );
    assert.ok(customHtml.includes("object-position:82% 24%"), `Expected 82% 24%, got: ${customHtml}`);

    const clampedHtml = renderRemotionElement(
      React.createElement(authMod.SelectiveDesaturationMedia, {
        mediaUrl: "https://example.com/executive.jpg",
        focalPoint: { x: 99, y: 2 },
        alt: "Clamped",
        direction: "rtl",
      }),
    );
    assert.ok(clampedHtml.includes("object-position:90% 10%"), `Expected clamped 90% 10%, got: ${clampedHtml}`);

    const defaultFaceSafeHtml = renderRemotionElement(
      React.createElement(authMod.SelectiveDesaturationMedia, {
        mediaUrl: "https://example.com/executive.jpg",
        alt: "FaceSafeDefault",
        direction: "rtl",
      }),
    );
    assert.ok(defaultFaceSafeHtml.includes("object-position:50% 22%"), `Expected default 50% 22%, got: ${defaultFaceSafeHtml}`);
  } finally {
    cleanAdapter();
    cleanAuth();
  }
});
