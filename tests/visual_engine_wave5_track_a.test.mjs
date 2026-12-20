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

function renderWithRemotionContext(
  element,
  { width = 1080, height = 1920, fps = 60, durationInFrames = 180, frame = 24 } = {},
) {
  const Provider = remotion?.Internals?.RemotionContextProvider;
  assert.ok(
    Provider,
    "remotion.Internals.RemotionContextProvider must be available for SSR checks",
  );

  const contexts = {
    mediaEnabledContext: true,
    compositionManagerCtx: {
      compositions: [],
      canvasContent: null,
      currentCompositionMetadata: null,
      currentAssetMetadata: null,
    },
    videoContext: {
      id: "wave5-track-a",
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
      frame: { "wave5-track-a": frame },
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
      frameRef: { current: { "wave5-track-a": frame } },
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

function assertCleanRtlMarkup(html, label) {
  assert.equal(typeof html, "string", `${label}: rendered HTML must be string`);
  assert.ok(html.length > 80, `${label}: rendered markup unexpectedly empty`);
  assert.ok(
    html.includes('dir="rtl"') || html.includes("dir=\"rtl\""),
    `${label}: missing dir="rtl"`,
  );
  assert.ok(
    !/>\s*NaN\s*</i.test(html) && !/\bNaN(?:px|%|deg|em|rem)?[;,"'\s]/i.test(html),
    `${label}: detected NaN leak`,
  );
  assert.ok(
    !/>\s*undefined\s*</i.test(html) && !/undefinedpx/i.test(html),
    `${label}: detected undefined leak`,
  );
}

function buildArabicRichPayload(overrides = {}) {
  return {
    eyebrow: "ملف أثر • تحليل سلوكي",
    headline: "لماذا يقتنع العقل بالوهم الأول قبل فحص الدليل؟",
    subheadline: "تجربة ميدانية تكشف كيف يصنع التنافر المعرفي قناعة صامتة.",
    body: "تشير السجلات الموثقة إلى أن الانطباع الأولي يوجه الانتباه قبل تدخل التحليل الواعي.",
    statValue: "74%",
    statLabel: "نسبة الانحياز الإدراكي",
    items: [
      "تثبيت الإشارة الأولى في الذاكرة",
      "تجاهل الاحتمال الإحصائي المعاكس",
      "تبرير القرار عاطفياً بعد وقوعه",
    ],
    quote: "العقل يبرّر قراره بعد اتخاذه أكثر مما يحسبه قبله.",
    author: "ديفيد ماكراني",
    sourceLabel: "أنت لست بهذا الذكاء • فصل 04",
    emphasisWord: "التنافر",
    chapterLabel: "الفصل 01",
    caseNumber: "ATHAR-09",
    bookTitle: "أنت لست بهذا الذكاء",
    bookSubtitle: "دراسات في الخداع المعرفي",
    comparison: {
      leftTitle: "الاعتقاد الشائع",
      leftItems: ["ثقة فورية", "تسرع في الحكم"],
      rightTitle: "الواقع التجريبي",
      rightItems: ["تحيز مرجعي", "أثر التنافر المعرفي"],
      badge: "مقابل",
    },
    timeline: [
      { date: "1957", label: "صياغة نظرية التنافر", detail: "ليون فيستنجر" },
      { date: "1974", label: "خرائط التحيزات", detail: "كانيمان وتفيرسكي", highlighted: true },
      { date: "2024", label: "التطبيق المعاصر", detail: "رصد سلوكي رقمي" },
    ],
    series: [
      { label: "١", value: 42 },
      { label: "٢", value: 65 },
      { label: "٣", value: 84 },
      { label: "انهيار", value: 21, alert: true },
    ],
    radarAxes: [
      { axis: "الإلحاح", value: 88 },
      { axis: "الفضول", value: 92 },
      { axis: "الدليل", value: 79 },
      { axis: "التباين", value: 85 },
      { axis: "الوضوح", value: 81 },
    ],
    institution: "مختبر علم النفس السلوكي",
    publicationYear: "1979",
    subjectRole: "باحث في الإدراك",
    watermarkWord: "أثر",
    nextChapterTeaser: "لكن المفاجأة تبدأ في الخطوة التالية...",
    redactedText: "التنافر المعرفي الخفي",
    mediaUrl: undefined,
    ...overrides,
  };
}

ensureTsxHooks();

test("Wave 5 Part 4a: ALL 200 templates (T001-T200) SSR-render cleanly in 9:16 RTL Arabic mode without mediaUrl", async () => {
  const { TEMPLATE_REGISTRY } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/registry.ts")).href
  );
  const { TemplateRenderer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/TemplateRenderer.tsx")).href
  );
  const { AtmosphereStage } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/atmosphere.tsx")).href
  );

  assert.equal(TEMPLATE_REGISTRY.length, 200);
  const arabicPayload = buildArabicRichPayload();

  for (let i = 0; i < TEMPLATE_REGISTRY.length; i += 1) {
    const tpl = TEMPLATE_REGISTRY[i];
    const html = renderWithRemotionContext(
      React.createElement(
        AtmosphereStage,
        {
          emotionTone:
            i % 4 === 0
              ? "tension"
              : i % 4 === 1
                ? "analytical"
                : i % 4 === 2
                  ? "stark_fact"
                  : "story",
          isStoryMoment: i === 0 || i === 199,
          showLightLeak: i === 199,
          viewportMode: "9:16",
          direction: "rtl",
          seedKey: `wave5-${tpl.id}`,
        },
        React.createElement(TemplateRenderer, {
          templateId: tpl.id,
          payload: arabicPayload,
          viewportMode: "9:16",
          direction: "rtl",
          dna: "athar_dossier",
          durationInFrames: 120,
          showGoalGradientBar: false,
          embeddedInAtmosphere: true,
        }),
      ),
      { width: 1080, height: 1920, fps: 60, durationInFrames: 120, frame: 30 },
    );

    assertCleanRtlMarkup(html, `9:16-RTL[${tpl.id}:${tpl.archetypeId}]`);
    const plainText = html.replace(/<[^>]+>/g, " ");
    assert.ok(
      /[\u0600-\u06FF]{2,}/.test(plainText),
      `Expected Arabic text rendered in ${tpl.id}`,
    );
  }

  // Verify RTL stamp localization on key psychological & documentary templates
  const mythHtml = renderWithRemotionContext(
    React.createElement(TemplateRenderer, {
      templateId: "T137",
      payload: arabicPayload,
      viewportMode: "9:16",
      direction: "rtl",
      dna: "athar_dossier",
      durationInFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 120, frame: 45 },
  );
  assert.ok(mythHtml.includes("خرافة"), "T137 RTL must localize MYTH -> خرافة");
  assert.ok(mythHtml.includes("موثّق"), "T137 RTL must localize VERIFIED -> موثّق");

  const flawHtml = renderWithRemotionContext(
    React.createElement(TemplateRenderer, {
      templateId: "T149",
      payload: arabicPayload,
      viewportMode: "9:16",
      direction: "rtl",
      dna: "athar_dossier",
      durationInFrames: 120,
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 120, frame: 45 },
  );
  assert.ok(flawHtml.includes("خلل قاتل"), "T149 RTL must localize FATAL FLAW -> خلل قاتل");
});

test("Wave 5 Part 4b: verticalRtlAdapter enforces safe zones, mirrored RTL anchors, stamps, Miller's Law, density, fast hook, #97 anti-repeat & #92 Peak-End", async () => {
  const {
    VERTICAL_SAFE_ZONES_9X16,
    getRtlVisualAnchors,
    translateStampToArabic,
    enrichTrackAVisualScenes,
  } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/verticalRtlAdapter.ts")).href
  );
  const { TEMPLATE_BY_ID, isValidTemplateId } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/registry.ts")).href
  );

  // Safe zone and cognitive whitespace checks (#30)
  assert.equal(VERTICAL_SAFE_ZONES_9X16.top, 150);
  assert.equal(VERTICAL_SAFE_ZONES_9X16.bottom, 290);
  assert.equal(VERTICAL_SAFE_ZONES_9X16.left, 110);
  assert.equal(VERTICAL_SAFE_ZONES_9X16.right, 56);
  assert.ok(VERTICAL_SAFE_ZONES_9X16.minWhitespaceRatio >= 0.3);

  // Mirrored RTL anchors (#2, #3, #4)
  const anchors = getRtlVisualAnchors();
  assert.equal(anchors.direction, "rtl");
  assert.equal(anchors.readingFlow, "right-to-left");
  assert.equal(anchors.textAlign, "right");
  assert.ok(anchors.fPattern.topOrigin.xPct > anchors.fPattern.topHorizon.xPct);
  assert.ok(anchors.zPattern.topStart.xPct > anchors.zPattern.topEnd.xPct);
  assert.equal(anchors.gazeCueing.direction, "right-to-left");
  assert.equal(anchors.peripheralMotionPriming.entryEdge, "right");

  // Arabic stamp/badge localization
  assert.equal(translateStampToArabic("KEY EVIDENCE", "rtl"), "دليل محوري");
  assert.equal(translateStampToArabic("UNSOLVED", "rtl"), "لغز مفتوح");
  assert.equal(translateStampToArabic("VERIFIED", "rtl"), "موثّق");
  assert.equal(translateStampToArabic("MYTH", "rtl"), "خرافة");
  assert.equal(translateStampToArabic("FATAL FLAW", "rtl"), "خلل قاتل");

  // 16-scene Arabic narrative covering every beat category + long hook + 7-item list + dense card
  const rawArabicScenes = [
    {
      id: "sc01_hook",
      archetype: "hook-card",
      displayText:
        "لماذا يقتنع خصمك بك بمجرد أن تطلب منه خدمة صغيرة جداً دون أن تقدم له أي مقابل مالي أو تنازل كبير؟ هذه مفارقة غريبة تحيّر الجميع!",
      stampText: "UNSOLVED",
      estimatedDurationSec: 5.6,
    },
    {
      id: "sc02_compare",
      template: "comparison",
      displayText: "مقارنة بين خرافة تقديم الهدايا وحقيقة طلب المعروف الصغير في كسر العداوة",
      comparisonData: {
        sideALabel: "خرافة",
        sideAText: "قدّم له معروفاً كبيراً ليكف عن كرهك",
        sideBLabel: "حقيقة",
        sideBText: "اطلب خدمة بسيطة ليبرّر عقله مساعدتك",
      },
      estimatedDurationSec: 3.0,
    },
    {
      id: "sc03_human_stat",
      displayText: "أظهرت دراسة أن 78% من الأشخاص يغيّرون رأيهم بعد أول خدمة يقدّمونها للطرف الآخر",
      estimatedDurationSec: 3.0,
    },
    {
      id: "sc04_loss",
      displayText: "الخطر الأكبر هو خسارة ثقتك عندما تتجاهل أثر التنافر المعرفي في مفاوضاتك",
      stampText: "FATAL FLAW",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc05_study",
      archetype: "book-card",
      displayText: "في كتاب أنت لست بهذا الذكاء وثّق الباحثون هذه التجربة النفسية بجامعة مرموقة",
      bookTitle: "أنت لست بهذا الذكاء",
      authorName: "ديفيد ماكراني",
      stampText: "VERIFIED",
      estimatedDurationSec: 4.5,
    },
    {
      id: "sc06_list",
      displayText: "خطوات تطبيق الخدعة على أرض الواقع غداً بشكل عملي",
      steps: [
        "الخطوة الأولى: اطلب قلماً",
        "الخطوة الثانية: اشكره بصدق",
        "الخطوة الثالثة: اتركه يبرّر فعله",
        "الخطوة الرابعة: كرّر الحوار بهدوء",
        "الخطوة الخامسة: لا تتسرع",
        "الخطوة السادسة: راقب لغة جسده",
        "الخطوة السابعة: عزّز الثقة",
      ],
      dossier_items: ["1", "2", "3", "4", "5", "6"],
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc07_stat_odometer",
      displayText: "ارتفاع معدل التعاون بنسبة 64% خلال أسبوع واحد من التطبيق العملي",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc08_map",
      displayText: "رسم خريطة تطور العلاقة عبر الموقع والتواصل المستمر في بيئة العمل",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc09_mechanism",
      displayText: "آلية السبب والنتيجة التي تحول التوتر إلى ألفة نفسية متدرجة",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc10_depth",
      displayText: "تحت السطح توجد طبقات خفية من التبرير الذاتي تصنع القرار الصامت",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc11_evidence",
      displayText: "وثيقة أرشيفية قديمة تؤكد رواية بنجامين فرانكلين في القرن الثامن عشر",
      stampText: "KEY EVIDENCE",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc12_climax",
      displayText: "في لحظة الذروة الحاسمة ينقلب العداء الصامت إلى تحالف غير متوقع",
      estimatedDurationSec: 4.0,
    },
    {
      id: "sc13_outro",
      archetype: "signature-outro",
      displayText: "خلاصة الأثر: افهم كيف يبرر العقل أفعاله قبل أن تحاول إقناعه بالكلام",
      estimatedDurationSec: 3.5,
    },
  ];

  const enriched = enrichTrackAVisualScenes(rawArabicScenes, {
    direction: "rtl",
    viewportMode: "9:16",
    dna: "athar_dossier",
    fps: 60,
  });

  // Density + Hook split increased beat count while keeping scene 0 <= 3.0s
  assert.ok(enriched.length > rawArabicScenes.length, "Expected dense/slow hook beat to split");

  // Validate all scenes have valid T001-T200 template IDs
  for (const sc of enriched) {
    assert.ok(sc.template_id && isValidTemplateId(sc.template_id), `Invalid template_id on ${sc.id}`);
    assert.equal(sc.use_retention_engine, true);
    assert.ok(sc.visual_payload, `Missing visual_payload on ${sc.id}`);
    // #21 Miller's Law <= 4 items
    if (Array.isArray(sc.steps)) {
      assert.ok(sc.steps.length <= 4, `${sc.id} steps exceeded 4`);
    }
    if (Array.isArray(sc.dossier_items)) {
      assert.ok(sc.dossier_items.length <= 4, `${sc.id} dossier_items exceeded 4`);
    }
    if (Array.isArray(sc.visual_payload?.items)) {
      assert.ok(sc.visual_payload.items.length <= 4, `${sc.id} visual_payload.items exceeded 4`);
    }
    // #25 Density guard: card headline <= 7 words and body <= 16 words
    const hWords = (sc.visual_payload?.headline || "").trim().split(/\s+/).filter(Boolean);
    assert.ok(hWords.length <= 7, `${sc.id} headline too dense (${hWords.length} words)`);
    const bWords = (sc.visual_payload?.body || "").trim().split(/\s+/).filter(Boolean);
    assert.ok(bWords.length <= 16, `${sc.id} body too dense (${bWords.length} words)`);
  }

  // #91 Opening hook window: first scene uses Zeigarnik T101-T108 + tension + <= 3.0s
  const hookNum = Number(enriched[0].template_id.slice(1));
  assert.ok(
    hookNum >= 101 && hookNum <= 108,
    `Expected opening hook in T101-T108, got ${enriched[0].template_id}`,
  );
  assert.equal(enriched[0].emotion_tone, "tension");
  assert.ok((enriched[0].estimatedDurationSec ?? 0) <= 3.0);

  // #97 Strict 10-scene anti-repetition window & zero consecutive identical families
  for (let i = 0; i < enriched.length; i += 1) {
    const tid = enriched[i].template_id;
    const tpl = TEMPLATE_BY_ID[tid];
    const prevWindow = enriched.slice(Math.max(0, i - 10), i).map((s) => s.template_id);
    assert.equal(
      prevWindow.includes(tid),
      false,
      `Template ${tid} repeated within 10 scenes at index ${i}`,
    );
    if (i > 0) {
      const prevFamily = TEMPLATE_BY_ID[enriched[i - 1].template_id].family;
      assert.notEqual(
        tpl.family,
        prevFamily,
        `Consecutive family "${tpl.family}" repeated at index ${i}`,
      );
    }
  }

  // #75 Psychological pattern interrupts appear regularly across the sequence
  const psychCount = enriched.filter(
    (sc) => TEMPLATE_BY_ID[sc.template_id].group === "psychological",
  ).length;
  assert.ok(psychCount >= 4, `Expected regular psychological pattern interrupts, got ${psychCount}`);

  // #72 Breather beat exists on long sequence and never on closing beat
  assert.ok(
    enriched.some((sc) => sc.is_breather === true),
    "Expected at least one breather beat on multi-scene sequence",
  );
  assert.equal(enriched[enriched.length - 1].is_breather, false);

  // #92 Peak-End rule on climax & closing beats
  const closingScene = enriched[enriched.length - 1];
  assert.equal(closingScene.is_story_moment, true);
  assert.equal(closingScene.show_light_leak, true);
  assert.ok(
    enriched.filter((sc) => sc.is_story_moment && sc.show_light_leak).length >= 2,
    "Expected both climax and closing scenes tagged with is_story_moment & show_light_leak",
  );

  // Arabic stamp localization on scene 0 ("UNSOLVED" -> "لغز مفتوح")
  assert.equal(enriched[0].visual_payload?.stampLabel, "لغز مفتوح");
});

test("Wave 5 Part 4c: TrackAVerticalCover (1080x1920 RTL), TrackBThumbnail (1280x720 LTR), Track-A SceneRenderer & Root bundle sanity", async () => {
  const { ThumbnailComposition } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/ThumbnailComposition.tsx")).href
  );
  const { SceneRenderer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/SceneArchetypes.tsx")).href
  );
  const { ThemeProvider } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ThemeContext.tsx")).href
  );
  const { CaptionLayerProvider } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ArabicKineticText.tsx")).href
  );

  const rootSrc = fs.readFileSync(path.join(REPO_ROOT, "src/Root.tsx"), "utf8");
  assert.match(rootSrc, /id="TrackAVerticalCover"/);
  assert.match(rootSrc, /id="AtharFactoryVideo"/);
  assert.match(rootSrc, /id="AtharCover"/);
  assert.match(rootSrc, /id="ben-franklin-effect"/);
  assert.match(rootSrc, /width=\{1080\}/);
  assert.match(rootSrc, /height=\{1920\}/);

  // 1. TrackAVerticalCover 1080x1920 RTL
  const verticalCoverHtml = renderWithRemotionContext(
    React.createElement(ThumbnailComposition, {
      viewportMode: "9:16",
      direction: "rtl",
      title: "لا تساعده، اطلب منه!",
      badge: "ملف أثر • سرّ نفسي",
      accentStat: "2X",
      stampLabel: "EXPOSED",
      topic: "خدعة بنجامين فرانكلين",
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 1, frame: 0 },
  );
  assertCleanRtlMarkup(verticalCoverHtml, "TrackAVerticalCover(1080x1920 RTL)");
  assert.ok(verticalCoverHtml.includes("width:1080px;height:1920px"));
  assert.equal(/ملف\s*#?\d+/i.test(verticalCoverHtml), false, "Vertical cover must remain free of ملف #XX clutter stamps");

  // 2. TrackBThumbnail 1280x720 LTR remains 100% unaffected
  const trackBThumbHtml = renderWithRemotionContext(
    React.createElement(ThumbnailComposition, {
      title: "2X LOSS PAIN",
      badge: "ASYMMETRIC LOSS",
      accentStat: "-200%",
      topic: "Why losing $100 hurts twice as much",
    }),
    { width: 1280, height: 720, fps: 30, durationInFrames: 1, frame: 0 },
  );
  assert.ok(trackBThumbHtml.includes('dir="ltr"'));
  assert.ok(trackBThumbHtml.includes("width:1280px;height:720px"));
  const trackBPlain = trackBThumbHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.ok(trackBPlain.includes("2X LOSS PAIN"), "Expected TrackB headline rendered cleanly without clutter stamp");

  // 3. Track-A SceneRenderer supports BOTH retention T001-T200, breather, AND legacy Track-A scenes
  const benScript = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src/videos/ben-franklin-effect/script.json"), "utf8"),
  );
  const wrapProviders = (node) =>
    React.createElement(
      ThemeProvider,
      { themeId: "power", channelHandle: "@.athar953" },
      React.createElement(
        CaptionLayerProvider,
        { suppressInSceneCaptions: true, reserveCaptionZone: true },
        node,
      ),
    );

  // Legacy scene (no template_id) renders unchanged
  const legacyHtml = renderWithRemotionContext(
    wrapProviders(
      React.createElement(SceneRenderer, {
        slug: "ben-franklin-effect",
        scene: benScript.scenes[0],
        sceneIndex: 0,
        sceneStartFrame: 0,
        sceneDurationFrames: 180,
        sceneWords: [],
        resolvedAssets: {},
      }),
    ),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 30 },
  );
  assertCleanRtlMarkup(legacyHtml, "TrackA Legacy Scene01");

  // Retention template_id scene + read-only word timestamps (#93)
  const retentionHtml = renderWithRemotionContext(
    wrapProviders(
      React.createElement(SceneRenderer, {
        slug: "ben-franklin-effect",
        scene: {
          ...benScript.scenes[0],
          template_id: "T101",
          emotion_tone: "tension",
          is_story_moment: true,
          show_light_leak: true,
          emphasis_keyword: "معروفاً",
          editorial_callout: "لغز مفتوح",
        },
        sceneIndex: 0,
        sceneStartFrame: 0,
        sceneDurationFrames: 180,
        sceneWords: [
          {
            word: "معروفاً",
            sceneId: "Scene01",
            startMs: 1200,
            endMs: 1650,
            startFrame: 72,
            endFrame: 99,
          },
        ],
        resolvedAssets: {},
      }),
    ),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 40 },
  );
  assertCleanRtlMarkup(retentionHtml, "TrackA Retention T101 Scene");
  assert.ok(retentionHtml.includes('data-retention-template="T101"'));

  // Breather scene (#72)
  const breatherHtml = renderWithRemotionContext(
    wrapProviders(
      React.createElement(SceneRenderer, {
        slug: "ben-franklin-effect",
        scene: {
          ...benScript.scenes[4],
          is_breather: true,
          emotion_tone: "story",
        },
        sceneIndex: 4,
        sceneStartFrame: 0,
        sceneDurationFrames: 180,
        sceneWords: [],
        resolvedAssets: {},
      }),
    ),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 40 },
  );
  assertCleanRtlMarkup(breatherHtml, "TrackA FullBleedBreatherScene");

  // esbuild sanity check on Track-A Root + UniversalVideo
  const bundle = await esbuild.build({
    entryPoints: [
      path.join(REPO_ROOT, "src/Root.tsx"),
      path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx"),
    ],
    outdir: path.join(REPO_ROOT, ".cache", "wave5-esbuild-check"),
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

test("Wave 5 Part 4d: ZERO audio changes, ZERO Math.random, ZERO CSS transition/animation, and strict Wave 5 scope", () => {
  const visualEngineDir = path.join(REPO_ROOT, "src", "visual_engine");
  const visualFiles = fs
    .readdirSync(visualEngineDir)
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));

  const randomToken = ["Math", "random"].join(".");
  const audioWordRegex = /\bAudio\b/;
  const audioTagRegex = /<Audio\b/i;

  for (const fileName of visualFiles) {
    const content = fs.readFileSync(path.join(visualEngineDir, fileName), "utf8");
    assert.equal(content.includes(randomToken), false, `Forbidden ${randomToken} in ${fileName}`);
    assert.equal(audioTagRegex.test(content), false, `Forbidden <Audio in ${fileName}`);
    assert.equal(audioWordRegex.test(content), false, `Forbidden Audio identifier in ${fileName}`);
    assert.equal(/ffmpeg/i.test(content), false, `Forbidden ffmpeg in ${fileName}`);
    assert.equal(/\btts\b/i.test(content), false, `Forbidden tts in ${fileName}`);
  }

  // Verify verticalRtlAdapter.ts & ThumbnailComposition.tsx have zero CSS transition/animation
  for (const fileName of ["verticalRtlAdapter.ts", "ThumbnailComposition.tsx"]) {
    const content = fs.readFileSync(path.join(visualEngineDir, fileName), "utf8");
    assert.equal(/\btransition\s*:/.test(content), false, `Forbidden CSS transition in ${fileName}`);
    assert.equal(/\banimation\s*:/.test(content), false, `Forbidden CSS animation in ${fileName}`);
  }

  // Verify git diff on modified Track-A files contains ZERO audio edits
  const trackAFiles = [
    "src/Root.tsx",
    "src/shared/collage/types.ts",
    "src/shared/collage/UniversalVideo.tsx",
    "src/shared/collage/SceneArchetypes.tsx",
    "src/shared/collage/BehavioralSceneTemplates.tsx",
    "src/shared/collage/KineticAccent.tsx",
    "src/shared/collage/YoutubeWidescreenScene.tsx",
  ];
  const diffOutput = execFileSync("git", ["diff", "HEAD", "--", ...trackAFiles], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const changedLines = diffOutput
    .split(/\r?\n/)
    .filter((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"));

  for (const line of changedLines) {
    assert.equal(/<Audio\b/i.test(line), false, `Unexpected <Audio edit in diff: ${line}`);
    assert.equal(/\bAudioRig\b/.test(line), false, `Unexpected AudioRig edit in diff: ${line}`);
    assert.equal(/\buseVoiceEnergy\b/.test(line), false, `Unexpected useVoiceEnergy edit in diff: ${line}`);
    assert.equal(/\bsfxCue\b/i.test(line), false, `Unexpected sfxCue edit in diff: ${line}`);
    assert.equal(/\bffmpeg\b/i.test(line), false, `Unexpected ffmpeg edit in diff: ${line}`);
    assert.equal(/\bLUFS\b/i.test(line), false, `Unexpected LUFS edit in diff: ${line}`);
    assert.equal(line.includes(randomToken), false, `Unexpected ${randomToken} in diff: ${line}`);
  }

  // Verify AudioRig.tsx itself has zero diff
  const audioRigDiff = execFileSync("git", ["diff", "HEAD", "--", "src/shared/collage/AudioRig.tsx"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(audioRigDiff.trim(), "", "AudioRig.tsx must remain 100% unmodified");

  // Verify strict scope (forbidden directories untouched; ignore Python __pycache__)
  const forbiddenLines = execFileSync(
    "git",
    [
      "status",
      "--porcelain",
      "--",
      "src/track_b",
      "track_b",
      "web/src",
      "supabase",
      ".github/workflows",
      "tests/visual_engine_wave1.test.mjs",
      "tests/visual_engine_wave2.test.mjs",
      "tests/visual_engine_wave3.test.mjs",
      "tests/visual_engine_smoke.test.mjs",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" },
  )
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0 && !l.includes("__pycache__"));
  assert.equal(forbiddenLines.join("\n"), "", `Forbidden scope modified:\n${forbiddenLines.join("\n")}`);
});

test("Wave 5 Part 4e: Track-A 28s benchmark RTL stat order, retention default & variety, +15f tail hold & voice lock", async () => {
  ensureTsxHooks();
  const { formatRtlStatText, resolveScenePayload, tokenizeBidiStatSegments } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/tokens.ts")).href
  );
  const { AnticipatoryOdometer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/dataPrimitives.tsx")).href
  );
  const { KeyStatMonolith } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/documentaryArchetypes.tsx")).href
  );
  const {
    MythVsRealitySplitWipe,
    OdometerShockStat,
    ProbabilityGaugeDial,
    ProportionalGapShock,
    VisualAnchorContrast,
  } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/psychArchetypes.tsx")).href
  );
  const { SceneTransitionShell } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/motionPrimitives.tsx")).href
  );
  const { StatTimelineScene } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/BehavioralSceneTemplates.tsx")).href
  );
  const { KineticAccent } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/KineticAccent.tsx")).href
  );
  const {
    TRACK_A_VISUAL_TAIL_HOLD_FRAMES,
    calculateUniversalMetadata,
    computeTrackADurationWithVisualTail,
    isTrackARetentionEnabled,
  } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/UniversalVideo.tsx")).href
  );
  const { resolveSceneAssetPaths, shouldUseRetentionEngine } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/SceneArchetypes.tsx")).href
  );
  const { ThemeProvider } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ThemeContext.tsx")).href
  );
  const { CaptionLayerProvider } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ArabicKineticText.tsx")).href
  );
  const { TEMPLATE_BY_ID, isValidTemplateId } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/registry.ts")).href
  );
  const { enrichTrackAVisualScenes } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/verticalRtlAdapter.ts")).href
  );

  // 1) RTL Stat Number + Unit Preservation ("3 ثوان", NEVER "ثوان 3")
  assert.equal(formatRtlStatText("3 ثوان", "rtl"), "3 ثوان");
  assert.equal(formatRtlStatText("ثوان 3", "rtl"), "3 ثوان");
  assert.equal(formatRtlStatText("94%", "rtl"), "94%");
  assert.deepEqual(tokenizeBidiStatSegments("3 ثوان"), [
    { text: "3", isNumericLtr: true },
    { text: " ثوان", isNumericLtr: false },
  ]);

  const odomHtml = renderWithRemotionContext(
    React.createElement(AnticipatoryOdometer, {
      value: "3 ثوان",
      label: "النافذة الأولى للحكم الذهني",
      direction: "rtl",
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 60 },
  );
  assertCleanRtlMarkup(odomHtml, "AnticipatoryOdometer(3 ثوان RTL)");
  assert.ok(odomHtml.includes("unicode-bidi:isolate"), "Expected unicode-bidi:isolate on AnticipatoryOdometer");
  assert.ok(odomHtml.includes("ثوان"), "Expected intact cursive Arabic unit word ثوان");

  const monolithHtml = renderWithRemotionContext(
    React.createElement(KeyStatMonolith, {
      template: TEMPLATE_BY_ID.T011,
      payload: buildArabicRichPayload({ statValue: "3 ثوان", statLabel: "نافذة الانتباه الأولى" }),
      viewportMode: "9:16",
      direction: "rtl",
      channelDna: "athar_dossier",
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 90 },
  );
  assertCleanRtlMarkup(monolithHtml, "KeyStatMonolith(3 ثوان RTL)");
  assert.ok(monolithHtml.includes("unicode-bidi:isolate"));
  assert.ok(monolithHtml.includes(">3<"));
  assert.ok(monolithHtml.includes("ثوان"));

  const legacyStatHtml = renderWithRemotionContext(
    React.createElement(
      ThemeProvider,
      { themeId: "power", channelHandle: "@.athar953" },
      React.createElement(
        CaptionLayerProvider,
        { suppressInSceneCaptions: true, reserveCaptionZone: true },
        React.createElement(StatTimelineScene, {
          slug: "test-stat",
          scene: {
            id: "Scene04",
            archetype: "stat_timeline",
            template: "stat_timeline",
            narration: "خلال ثلاث ثوان يقرر المستمع هل يثق بك",
            displayText: "خلال ثلاث ثوان يقرر المستمع هل يثق بك",
            spokenText: "خلال ثلاث ثوان يقرر المستمع هل يثق بك",
            sfxCue: "chime-gold",
            assets: [],
            statData: { value: 3, suffix: " ثوان", unitLabel: "النافذة الذهنية الحاسمة" },
          },
          sceneIndex: 3,
          sceneStartFrame: 0,
          sceneDurationFrames: 180,
          sceneWords: [],
          resolvedAssets: {},
        }),
      ),
    ),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 90 },
  );
  assertCleanRtlMarkup(legacyStatHtml, "StatTimelineScene(3 ثوان RTL)");
  assert.ok(legacyStatHtml.includes("unicode-bidi:isolate"));
  assert.ok(legacyStatHtml.includes("ثوان"));

  const kaHtml = renderWithRemotionContext(
    React.createElement(
      ThemeProvider,
      { themeId: "power", channelHandle: "@.athar953" },
      React.createElement(KineticAccent, {
        spec: { type: "counter", from: 0, to: 10, suffix: " دقائق", label: "زمن القاعدة" },
        sceneDurationFrames: 180,
      }),
    ),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 120 },
  );
  assertCleanRtlMarkup(kaHtml, "KineticAccent(10 دقائق RTL)");
  assert.ok(kaHtml.includes("unicode-bidi:isolate"));
  assert.ok(kaHtml.includes("دقائق"));

  // 2) Restored Photo-Rich Track-A Default (Opt-in Wave 5) + 8-scene Short Structural Diversity
  const benScript = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "src/videos/ben-franklin-effect/script.json"), "utf8"),
  );
  assert.equal(isTrackARetentionEnabled({ script: benScript }), false, "Track-A must default to proven photo-rich SceneArchetypes");
  assert.equal(isTrackARetentionEnabled({ use_retention_engine: true, script: benScript }), true);
  assert.equal(isTrackARetentionEnabled({ script: { ...benScript, use_retention_engine: true } }), true);
  assert.equal(isTrackARetentionEnabled({ use_retention_engine: false, script: { ...benScript, use_retention_engine: true } }), false);
  assert.equal(shouldUseRetentionEngine(benScript.scenes[0]), false);
  assert.equal(shouldUseRetentionEngine({ ...benScript.scenes[0], template_id: "T101" }), true, "Explicit valid LLM template_id must still opt into Wave 5");
  assert.equal(shouldUseRetentionEngine({ ...benScript.scenes[0], template_id: "T101", use_retention_engine: false }), false);

  // Image asset display path resolution across imageUrl / mediaUrl / backgroundImage / photoUrl
  const resImageUrl = resolveSceneAssetPaths("ben-franklin-effect", { id: "s1", displayText: "اختبار", imageUrl: "https://example.com/a.jpg" });
  assert.equal(resImageUrl.heroCutout, "https://example.com/a.jpg");
  assert.equal(resImageUrl.backdrop, "https://example.com/a.jpg");
  const resMediaUrl = resolveSceneAssetPaths("ben-franklin-effect", { id: "s2", displayText: "اختبار", mediaUrl: "https://example.com/b.jpg" });
  assert.equal(resMediaUrl.heroCutout, "https://example.com/b.jpg");
  assert.equal(resMediaUrl.backdrop, "https://example.com/b.jpg");
  const resPhotoUrl = resolveSceneAssetPaths("ben-franklin-effect", { id: "s3", displayText: "اختبار", photoUrl: "https://example.com/c.jpg", backgroundImage: "https://example.com/bg.jpg" });
  assert.equal(resPhotoUrl.heroCutout, "https://example.com/c.jpg");
  assert.equal(resPhotoUrl.backdrop, "https://example.com/bg.jpg");

  // Zero fake '74%' / '82%' / '78%' / '100%' fallback when statValue is omitted
  const emptyResolved = resolveScenePayload({ headline: "لا ترفع صوتك في النقاش", body: "الصمت المدروس يكسب الجولة" }, "rtl");
  assert.equal(emptyResolved.statValue, "", "Must never invent fake 74% when statValue is omitted");

  const tplList = Object.values(TEMPLATE_BY_ID);
  const findTpl = (arch) => tplList.find((t) => t.archetypeId === arch);
  for (const [Comp, archId] of [
    [OdometerShockStat, "OdometerShockStat"],
    [KeyStatMonolith, "KeyStatMonolith"],
    [ProbabilityGaugeDial, "ProbabilityGaugeDial"],
    [ProportionalGapShock, "ProportionalGapShock"],
    [VisualAnchorContrast, "VisualAnchorContrast"],
  ]) {
    const htmlNoStat = renderWithRemotionContext(
      React.createElement(Comp, {
        template: findTpl(archId),
        payload: { headline: "التأثير الصامت في الحوار", body: "الهدوء يفرض هيبة الحضور" },
        viewportMode: "9:16",
        direction: "rtl",
        dna: "athar_dossier",
        durationInFrames: 180,
      }),
      { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 90 },
    );
    const textNoStat = htmlNoStat.replace(/<[^>]+>/g, " ");
    assert.equal(textNoStat.includes("74%"), false, `${archId} rendered fake 74%`);
    assert.equal(textNoStat.includes("82%"), false, `${archId} rendered fake 82%`);
    assert.equal(textNoStat.includes("78%"), false, `${archId} rendered fake 78%`);
    assert.equal(textNoStat.includes("100%"), false, `${archId} rendered fake 100%`);
  }

  // Never duplicate identical clauses or slice a single sentence into Myth vs Reality VS cards
  const singleClauseShort = [
    { id: "Scene01", template: "hook", displayText: "لماذا يبتعد الناس عن الشخص كثير التبرير؟", estimatedDurationSec: 3.1 },
    { id: "Scene02", template: "cutout_story", displayText: "التبرير المفرط يظهر ضعف الموقف أمام الحاضرين", estimatedDurationSec: 3.4 },
    { id: "Scene03", template: "cutout_story", displayText: "أغلب المتحدثين يظنون أن كثرة الشرح تقنع الخصم", estimatedDurationSec: 3.5 },
    { id: "Scene04", template: "comparison", displayText: "جملة قصيرة واحدة بلا طرفين للمقارنة", estimatedDurationSec: 3.4 },
    { id: "Scene05", template: "cutout_story", displayText: "احتمال فوزك يرتفع عندما تلتزم بالهدوء التام", estimatedDurationSec: 3.4 },
    { id: "Scene06", template: "cutout_story", displayText: "راقب رد الفعل أولاً قبل إضافة أي كلمة", estimatedDurationSec: 3.4 },
    { id: "Scene07", template: "peak_quote", displayText: "هيبتك تبدأ من الجملة التي قررت ألا تقولها", estimatedDurationSec: 3.2 },
  ];
  const enrichedNoFake = enrichTrackAVisualScenes(singleClauseShort, {
    direction: "rtl",
    viewportMode: "9:16",
    dna: "athar_dossier",
    fps: 60,
    preserveSceneCount: true,
  });
  for (const sc of enrichedNoFake) {
    assert.notEqual(sc.visual_payload?.statValue, "74%", `Scene ${sc.id} fabricated 74%`);
    if (sc.visual_payload?.comparison) {
      assert.notEqual(
        sc.visual_payload.comparison.leftTitle,
        sc.visual_payload.comparison.rightTitle,
        `Scene ${sc.id} duplicated comparison leftTitle === rightTitle`,
      );
      if (sc.visual_payload.comparison.leftItems?.length && sc.visual_payload.comparison.rightItems?.length) {
        assert.notEqual(
          sc.visual_payload.comparison.leftItems[0],
          sc.visual_payload.comparison.rightItems[0],
          `Scene ${sc.id} duplicated comparison items`,
        );
      }
    }
    assert.equal(
      ["MythVsRealitySplitWipe", "SymmetricSplitDuel", "OdometerShockStat", "ProbabilityGaugeDial"].includes(
        TEMPLATE_BY_ID[sc.template_id].archetypeId,
      ),
      false,
      `Statless/comparisonless scene ${sc.id} must not route to fake VS/Stat archetype (${TEMPLATE_BY_ID[sc.template_id].archetypeId})`,
    );
  }
  const mythDupFallbackHtml = renderWithRemotionContext(
    React.createElement(MythVsRealitySplitWipe, {
      template: findTpl("MythVsRealitySplitWipe"),
      payload: {
        headline: "جملة واحدة مكررة",
        comparison: {
          leftTitle: "الصمت قوة",
          leftItems: ["الصمت قوة"],
          rightTitle: "الصمت قوة",
          rightItems: ["الصمت قوة"],
        },
      },
      viewportMode: "9:16",
      direction: "rtl",
      dna: "athar_dossier",
      durationInFrames: 180,
    }),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 90 },
  );
  assert.equal(mythDupFallbackHtml.includes("خرافة"), false, "Identical comparison sides must not stamp خرافة");

  // Clipped dark rotated square fix in SceneTransitionShell at frame 0
  for (const styleType of ["geometric_mask_wipe", "file_folder_slide"]) {
    const transHtml = renderWithRemotionContext(
      React.createElement(
        SceneTransitionShell,
        { styleType, direction: "rtl", mood: "editorial", accentColor: "#C99A2E" },
        React.createElement("div", { style: { width: "100%", height: "100%" } }, "Test Scene"),
      ),
      { width: 1080, height: 1920, fps: 60, durationInFrames: 180, frame: 0 },
    );
    assert.ok(transHtml.includes("overflow:hidden"), `${styleType} must clip via overflow:hidden`);
    assert.equal(/rotate\(-?\d+(?:\.\d+)?deg\)/.test(transHtml), false, `${styleType} must not rotate frame corners`);
  }

  const eightSceneShort = [
    { id: "Scene01", template: "hook", displayText: "لماذا يخسر الأذكى غالباً في أول ثلاث ثوان من المفاوضة؟", estimatedDurationSec: 3.0 },
    { id: "Scene02", template: "pause_dossier", displayText: "عندما تبرر موقفك بسرعة وتقاطع السؤال تمنح خصمك زمام المبادرة", dossier_items: ["التبرير السريع يكشف التوتر", "مقاطعة السؤال تضيع المعلومات", "الاندفاع يمنح الطرف الآخر السيطرة"], estimatedDurationSec: 3.4 },
    { id: "Scene03", template: "cutout_story", displayText: "في كتاب لا تقسم الفرق يشرح كريس فوس قاعدة الصمت التكتيكي", bookTitle: "لا تقسم الفرق أبداً", authorName: "كريس فوس", estimatedDurationSec: 3.4 },
    { id: "Scene04", template: "comparison", displayText: "الجدال المباشر يدفع خصمك للدفاع بينما السؤال الهادئ يدفعه للاعتراف", comparisonData: { sideALabel: "الجدال", sideAText: "دفاع وانغلاق فوري", sideBLabel: "السؤال الهادئ", sideBText: "كشف النوايا بوضوح" }, estimatedDurationSec: 3.5 },
    { id: "Scene05", template: "stat_timeline", displayText: "ثلاث ثوان فقط من الصمت بعد الجملة تغيّر مجرى الاجتماع", statData: { value: 3, suffix: " ثوان", unitLabel: "صمت تكتيكي محسوب" }, estimatedDurationSec: 3.3 },
    { id: "Scene06", template: "cutout_story", displayText: "قل مثلاً يبدو أنك ترى أن هذا السعر غير عادل ثم اصمت تماماً", estimatedDurationSec: 3.5 },
    { id: "Scene07", template: "practical", displayText: "استمع لنبرة الصوت كرر آخر ثلاث كلمات وامنح ثلاث ثوان للرد", steps: ["استمع لنبرة الصوت", "كرر آخر ثلاث كلمات", "امنح ثلاث ثوان للرد"], estimatedDurationSec: 3.6 },
    { id: "Scene08", template: "peak_quote", displayText: "الصمت في اللحظة الصحيحة أقوى من أي حجة طويلة — كريس فوس", quoteText: "الصمت في اللحظة الصحيحة أقوى من أي حجة — كريس فوس", estimatedDurationSec: 3.2 },
  ];

  const enriched8 = enrichTrackAVisualScenes(eightSceneShort, {
    direction: "rtl",
    viewportMode: "9:16",
    dna: "athar_dossier",
    fps: 60,
    preserveSceneCount: true,
  });
  assert.equal(enriched8.length, 8);
  assert.ok(Number(enriched8[0].template_id.slice(1)) >= 101 && Number(enriched8[0].template_id.slice(1)) <= 108);
  assert.equal(TEMPLATE_BY_ID[enriched8[0].template_id].accentRole, "red");
  for (let i = 0; i < enriched8.length; i += 1) {
    assert.ok(isValidTemplateId(enriched8[i].template_id));
    assert.equal(enriched8[i].is_breather, false, `Short 8-scene must not emit sparse breather void at ${i}`);
    if (i > 0) {
      assert.notEqual(
        TEMPLATE_BY_ID[enriched8[i].template_id].family,
        TEMPLATE_BY_ID[enriched8[i - 1].template_id].family,
      );
    }
  }
  const archetypes8 = new Set(enriched8.map((sc) => TEMPLATE_BY_ID[sc.template_id].archetypeId));
  assert.ok(["OpenLoopUnsolvedHook", "RedactedBarReveal", "IncompleteThreeSlotList", "LossAversionWarningPlate", "SilhouetteToRevealStage"].includes(TEMPLATE_BY_ID[enriched8[0].template_id].archetypeId));
  assert.ok([...archetypes8].some((a) => ["ChecklistEvidenceSheet", "IncompleteThreeSlotList", "ThreeCardProximityGrid", "EvidenceFileFolder"].includes(a)));
  assert.ok([...archetypes8].some((a) => ["MythVsRealitySplitWipe", "SymmetricSplitDuel", "VisualAnchorContrast", "TwoColumnEvidenceMatrix"].includes(a)));
  assert.ok([...archetypes8].some((a) => ["OdometerShockStat", "KeyStatMonolith", "ProbabilityGaugeDial", "CauseEffectMechanismFlow"].includes(a)));
  assert.ok([...archetypes8].some((a) => ["ProcessFlowChain", "IncompleteThreeSlotList", "ChecklistEvidenceSheet"].includes(a)));
  assert.equal(enriched8[7].is_story_moment, true);
  assert.equal(enriched8[7].show_light_leak, true);

  // 3) +15 frames visual tail hold without modifying <Audio> or AudioRig
  assert.equal(TRACK_A_VISUAL_TAIL_HOLD_FRAMES, 15);
  assert.equal(computeTrackADurationWithVisualTail(1680), 1695);
  const fakeTimings = {
    slug: "test-tail-hold",
    voice: "ar-SA-HamedNeural",
    fps: 60,
    totalMs: 28000,
    audioDurationMs: 28000,
    loopTailFrames: 0,
    totalFrames: 1680,
    usedFallbackTimings: false,
    seamlessLoop: true,
    scenes: [],
    words: [],
  };
  const metaResult = await calculateUniversalMetadata({
    props: {
      slug: "nonexistent-local-slug-for-timings-fallback",
      platform: "tiktok",
      fps: 60,
      seamless_loop: true,
      script: benScript,
      timings: fakeTimings,
    },
    defaultProps: {},
    abortSignal: new AbortController().signal,
    compositionId: "test",
    isRendering: false,
  });
  assert.equal(metaResult.durationInFrames, 1695, "Expected exact +15 frames visual tail hold after timingsScaledTotal");

  // 4) Locked Voice Configuration & Zero Filler Copy Checks
  const produceSrc = fs.readFileSync(path.join(REPO_ROOT, "web/functions/api/autopilot/produce.js"), "utf8");
  const exploitSrc = fs.readFileSync(path.join(REPO_ROOT, "web/functions/api/exploit-winner.js"), "utf8");
  const extractSrc = fs.readFileSync(path.join(REPO_ROOT, "web/functions/api/extract-shorts.js"), "utf8");
  const directorSrc = fs.readFileSync(path.join(REPO_ROOT, "scripts/cloud_director.py"), "utf8");
  const voiceMjsSrc = fs.readFileSync(path.join(REPO_ROOT, "scripts/generate-voice.mjs"), "utf8");
  const voicePySrc = fs.readFileSync(path.join(REPO_ROOT, "scripts/xtts_voice_engine.py"), "utf8");

  for (const s of [produceSrc, exploitSrc, extractSrc, directorSrc, voiceMjsSrc, voicePySrc]) {
    assert.ok(s.includes("pNInz6obpgDQGcFmaJgB"), "Expected locked ElevenLabs documentary voice Adam (pNInz6obpgDQGcFmaJgB)");
    assert.ok(s.includes("ar-SA-HamedNeural"), "Expected locked Edge primary voice ar-SA-HamedNeural");
  }
  assert.equal(voiceMjsSrc.includes("FALLBACK_ELEVENLABS_VOICE_ID"), false);
  assert.equal(voicePySrc.includes("_resolve_elevenlabs_fallback_voice"), false);
  assert.equal(exploitSrc.includes('voice: "ar-JO-TaimNeural"'), false);
  assert.equal(directorSrc.includes('for pad in ("مؤشر الخطر الصامت"'), false);
  assert.equal(directorSrc.includes("البند الثالث يكشف الحقيقة الصامتة"), false);
  assert.equal(exploitSrc.includes('outScene.dossier_items = ["مؤشر الخطر الصامت"'), false);
  assert.equal(exploitSrc.includes("البند الثالث يكشف الحقيقة الصامتة"), false);
  assert.equal(produceSrc.includes("use_retention_engine: true"), false, "produce.js must not override Track-A photo-rich default");
  assert.equal(directorSrc.includes('"use_retention_engine": True'), false, "cloud_director.py must not override Track-A photo-rich default");
  assert.ok(produceSrc.includes("75-95 Arabic words"), "produce.js must enforce 75-95 Arabic words for 7-9 scenes");
  assert.ok(directorSrc.includes("75-95 words"), "cloud_director.py must enforce 75-95 words for 7-9 scenes");
  assert.ok(voicePySrc.includes("(2, 5, 10)") && voicePySrc.includes("[TTS] Active provider="), "Python TTS must retry Charon 4x (2/5/10s) and log active provider");
  assert.ok(voiceMjsSrc.includes("[2000, 5000, 10000]") && voiceMjsSrc.includes("[TTS] Active provider="), "Node TTS must retry Charon 4x (2/5/10s) and log active provider");
});

test("Pillar 1B Remotion fixes: StatTimeline 1637 target counter, Arabic question punctuation, and non-generic CleanTypographyFallback", async () => {
  ensureTsxHooks();
  const { buildTrackAVisualPayload } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/verticalRtlAdapter.ts")).href
  );
  const { normalizeArabicQuestionPunctuation } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/ArabicKineticText.tsx")).href
  );
  const { CleanTypographyFallback } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/shared/collage/PaperCutout.tsx")).href
  );
  const { THEMES } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/config/themes.ts")).href
  );
  const { EMOTION_TONE_PALETTE } = await import(
    pathToFileURL(path.join(REPO_ROOT, "src/visual_engine/atmosphere.tsx")).href
  );

  const tulipPayload = buildTrackAVisualPayload(
    {
      id: "Scene04",
      template: "stat_timeline",
      displayText: "بين عامي 1634 و1637 انفجرت فقاعة التوليب",
      statData: {
        from: 1634,
        to: 1637,
        unitLabel: "سنة السقوط",
        timelineTicks: ["1634", "1637"],
      },
      estimatedDurationSec: 3.5,
    },
    { direction: "rtl", sceneIndex: 3 },
  );
  assert.equal(tulipPayload.statValue, "1637");
  assert.notEqual(tulipPayload.statValue, "30");

  assert.equal(normalizeArabicQuestionPunctuation("هل تثق بحدسك الآن?"), "هل تثق بحدسك الآن؟");

  const emptyFallbackHtml = renderWithRemotionContext(
    React.createElement(CleanTypographyFallback, {}),
    { width: 1080, height: 1920, fps: 60, durationInFrames: 90, frame: 10 },
  );
  assert.equal(emptyFallbackHtml, "");

  // Zero sky-blue / cyan / emerald in active Athar themes & atmosphere tones
  const serializedThemes = JSON.stringify({ THEMES, EMOTION_TONE_PALETTE });
  assert.equal(/#4A89B8|#1E4E79|#109668|#34D399|#065F46|#4B6B8A|#38BDF8/i.test(serializedThemes), false);
});
