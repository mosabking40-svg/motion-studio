import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

import {
  NEURAL_SVG_HEIGHT,
  NEURAL_SVG_WIDTH,
  buildCubicBezierPath,
  buildNeuralPipelineGraph,
} from "../src/components/neural/neuralPipelineGraph.ts";
import {
  buildAssemblyTimelineModel,
  clampPlayheadTime,
  formatAtharFileBadge,
  formatFocalObjectPosition,
  formatTimecode,
  getSceneSurgicalRepairs,
  resolveSceneAtTime,
} from "../src/components/assembly/assemblyRoomModel.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { build } = require(path.join(WEB_ROOT, "node_modules/esbuild"));
const React = require(path.join(WEB_ROOT, "node_modules/react"));
const { renderToStaticMarkup } = require(path.join(WEB_ROOT, "node_modules/react-dom/server"));

async function renderTsxComponent(relEntryPath, exportName, props) {
  const entryAbs = path.join(WEB_ROOT, relEntryPath);
  const res = await build({
    entryPoints: [entryAbs],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react-dom", "lucide-react"],
  });
  const code = res.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
  // Load via module graph only for non-react bundled chunks; use inline lucide stub when needed
  void dataUrl;
  // Bundle WITH lucide-react resolved from web/node_modules and react marked external via shim
  const bundled = await build({
    entryPoints: [entryAbs],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    external: ["react", "react-dom"],
    nodePaths: [path.join(WEB_ROOT, "node_modules")],
  });
  const mod = { exports: {} };
  const fn = new Function("require", "module", "exports", bundled.outputFiles[0].text);
  fn(
    (id) => {
      if (id === "react") return React;
      if (id === "react-dom") return require(path.join(WEB_ROOT, "node_modules/react-dom"));
      return require(id);
    },
    mod,
    mod.exports,
  );
  const Comp = mod.exports[exportName];
  assert.equal(typeof Comp, "function", `${exportName} must be exported from ${relEntryPath}`);
  return renderToStaticMarkup(React.createElement(Comp, props));
}

const DEFAULT_FLAGS = {
  ENABLE_SCRIPT_CRITIC: true,
  ENABLE_CODE_GUARD: true,
  ENABLE_VISUAL_CRITIC: true,
  APPROVAL_MODE: "manual",
};

test("live_assembly_room_partial_in_progress_render_state", async () => {
  const renderingEpisode = {
    id: "ep-rendering-105",
    slug: "athar-tt-105",
    platform: "tiktok",
    target_duration_sec: 32,
    file_number: 105,
    user_prompt: "لماذا يتمسك البشر بالقرارات الخاسرة؟",
    status: "rendering",
    title: "وهم التكلفة الغارقة",
    caption: null,
    pinned_comment: null,
    cover_headline: null,
    script_json: { slug: "athar-tt-105", file_number: 105, scenes: [] },
    video_url: null,
    cover_url: null,
    contact_sheet_url: null,
    actual_duration_sec: null,
    error_log: null,
    created_at: "2026-12-13T11:00:00.000Z",
  };

  // 1. Model handles null scriptJson / empty scenes / missing contact_sheet / missing video gracefully
  const model = buildAssemblyTimelineModel({
    episodeId: renderingEpisode.id,
    episode: renderingEpisode,
    scriptJson: null,
    criticReport: null,
  });

  assert.equal(model.isStreamingPartial, true);
  assert.equal(model.isInProgress, true);
  assert.equal(model.aspectRatio, "9:16");
  assert.equal(model.fileBadge, "ملف أثر #105");
  assert.equal(model.videoInlineUrl, null);
  assert.equal(model.videoDownloadUrl, null);
  assert.equal(model.scenes.length, 4);
  assert.equal(model.totalDurationSec, 32);
  assert.ok(model.rulerTicks.length >= 4);
  assert.equal(model.audioWaveformBars.length, 72);
  assert.ok(model.scenes.every((s) => s.isStreamingStage && s.assetGuardBadge === "Clean Type"));

  // 2. Real React render via AssemblyRoomPage produces full UI with zero crashes
  const html = await renderTsxComponent("src/pages/AssemblyRoomPage.tsx", "AssemblyRoomPage", {
    episodeId: renderingEpisode.id,
    episode: renderingEpisode,
    criticReport: null,
    contactSheetUrl: null,
    scriptJson: renderingEpisode.script_json,
    pipelineFlags: DEFAULT_FLAGS,
    loading: false,
    error: null,
    onBackToArchive: () => {},
    onRefresh: async () => {},
  });

  assert.match(html, /data-package-4b-host="LiveAssemblyRoom"/);
  assert.match(html, /data-component="LiveAssemblyRoom"/);
  assert.match(html, /LIVE STREAMING STAGES/);
  assert.match(html, /ملف أثر #105/);
  assert.match(html, /VISUALS/);
  assert.match(html, /AUDIO/);
  assert.match(html, /CAPTIONS/);
  assert.match(html, /data-testid="assembly-playhead"/);
  assert.match(html, /قيد الرندر/);

  // 3. Missing episode state renders clean not-found card without throwing
  const emptyHtml = await renderTsxComponent("src/pages/AssemblyRoomPage.tsx", "AssemblyRoomPage", {
    episodeId: "missing-ep-999",
    episode: null,
    criticReport: null,
    contactSheetUrl: null,
    scriptJson: null,
    pipelineFlags: DEFAULT_FLAGS,
    loading: false,
    error: null,
    onBackToArchive: () => {},
    onRefresh: async () => {},
  });
  assert.match(emptyHtml, /لم يتم العثور على الحلقة المطلوبة/);
});

test("live_assembly_room_completed_state_focal_point_scrubbing_and_surgical_repairs", async () => {
  const scriptJson = {
    slug: "athar-tt-104",
    platform: "tiktok",
    fps: 30,
    file_number: 104,
    title: "تجربة آش للامتثال الجماعي",
    contact_sheet_url:
      "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/sheet-104.png",
    scenes: [
      {
        id: "Scene01",
        technique_id: "portrait_gaze_life",
        confidence_score: 0.91,
        selection_reason: "Detected centered upper face inside portrait safe bounds",
        asset_guard_passed: true,
        focalPoint: { x: 38, y: 24 },
        selectedMediaUrl: "https://images.example.com/asch-subject.jpg",
        hookHeadline: "لماذا يوافق العقل على الخطأ الواضح؟",
        card_text: ["75% انصاعوا لخطأ الجماعة", "الضغط الصامت يبدل الإدراك"],
        displayText: "في عام 1951 جلس متطوع وحيد أمام سبعة ممثلين اتفقوا على الكذب.",
        spokenText: "في عام 1951 جلس متطوع وحيد أمام سبعة ممثلين اتفقوا على الكذب.",
        estimatedDurationSec: 8,
      },
      {
        id: "Scene02",
        technique_id: "clean_typography",
        confidence_score: 0.72,
        selection_reason: "VisualCritic surgical repair: switched low-contrast plate to clean_typography",
        asset_guard_passed: false,
        rejected_fallback: "clean_typography",
        hookHeadline: "الأغلبية تصنع وهماً بصرياً",
        steps: ["كسر الإجماع يحتاج صوتاً واحداً", "الشك الصامت يتبدد بوجود شريك"],
        displayText: "بمجرد وجود شخص واحد خالف المجموعة هبط الامتثال فوراً إلى خمسة بالمئة.",
        spokenText: "بمجرد وجود شخص واحد خالف المجموعة هبط الامتثال فوراً إلى خمسة بالمئة.",
        estimatedDurationSec: 10,
      },
      {
        id: "Scene03",
        technique_id: "archival_document_zoom",
        confidence_score: 0.87,
        selection_reason: "Document archival zoom matched primary journal evidence",
        asset_guard_passed: true,
        focalPoint: { x: 60, y: 45 },
        mediaUrl: "https://images.example.com/asch-paper-1951.jpg",
        hookHeadline: "دراسة سولومون آش 1951",
        displayText: "هل رأيت رأياً خاطئاً يسود لأن الجميع سكتوا خوفاً من الخروج عن الصف؟",
        spokenText: "هل رأيت رأياً خاطئاً يسود لأن الجميع سكتوا خوفاً من الخروج عن الصف؟",
        estimatedDurationSec: 10,
      },
    ],
  };

  const criticReport = {
    id: "rep-104",
    episode_number: 104,
    pitch_id: "pitch-104",
    blueprint: "athar_tiktok_ar",
    overall_passed: true,
    retries_used: 1,
    script_critic_report: { passed: true, score: 9.2, word_count: 72 },
    code_guard_report: { passed: true, violations_found: [], applied_repairs_count: 0 },
    visual_critic_report: {
      passed: true,
      score: 8.9,
      defects: ["bad_face_crop on Scene02"],
      retries_used: 1,
    },
    applied_repairs: [
      {
        tier: "visual_critic",
        rule: "visual_bad_face_crop",
        recommended_action: "switch_to_clean_typography",
        scene_index: 1,
        scene_id: "Scene02",
        frame_number: 390,
        summary: "Surgical repair (switch_to_clean_typography) applied exclusively to Scene02",
      },
    ],
    contact_sheet_url: scriptJson.contact_sheet_url,
    vision_fallback_used: false,
    created_at: "2026-12-13T12:00:00.000Z",
  };

  const completedEpisode = {
    id: "ep-completed-104",
    slug: "athar-tt-104",
    platform: "tiktok",
    target_duration_sec: 28,
    actual_duration_sec: 28,
    file_number: 104,
    user_prompt: "تجربة آش للامتثال الجماعي",
    status: "completed",
    title: "تجربة آش للامتثال الجماعي",
    caption: null,
    pinned_comment: null,
    cover_headline: "لماذا نصدق الأغلبية المخطئة؟",
    script_json: scriptJson,
    video_url:
      "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-104/athar-tt-104.mp4",
    cover_url: "https://images.example.com/cover-104.jpg",
    contact_sheet_url: scriptJson.contact_sheet_url,
    error_log: null,
    created_at: "2026-12-13T12:05:00.000Z",
  };

  const model = buildAssemblyTimelineModel({
    episodeId: completedEpisode.id,
    episode: completedEpisode,
    scriptJson,
    criticReport,
  });

  // Verify timecode & scene-to-timeline segmentation
  assert.equal(model.isStreamingPartial, false);
  assert.equal(model.isInProgress, false);
  assert.equal(model.fileBadge, "ملف أثر #104");
  assert.equal(formatAtharFileBadge(104, "athar-tt-104"), "ملف أثر #104");
  assert.equal(formatTimecode(12.4, 30), "00:12.4 • F372");
  assert.equal(model.totalDurationSec, 28);
  assert.equal(model.scenes.length, 3);
  assert.deepEqual(
    model.scenes.map((s) => [s.startSec, s.endSec]),
    [
      [0, 8],
      [8, 18],
      [18, 28],
    ],
  );

  // Verify focalPoint -> objectPosition & asset_guard badges
  assert.equal(model.scenes[0].assetGuardBadge, "OK");
  assert.deepEqual(model.scenes[0].focalPoint, { x: 38, y: 24 });
  assert.equal(model.scenes[0].objectPosition, "38% 24%");
  assert.equal(formatFocalObjectPosition({ x: 38, y: 24 }), "38% 24%");

  assert.equal(model.scenes[1].assetGuardBadge, "Clean Type");
  assert.equal(model.scenes[1].isCleanTypography, true);
  assert.equal(model.scenes[2].assetGuardBadge, "OK");
  assert.equal(model.scenes[2].objectPosition, "60% 45%");

  // Verify Playhead scrubbing -> active scene resolution
  assert.equal(clampPlayheadTime(-5, 28), 0);
  assert.equal(clampPlayheadTime(99, 28), 28);
  assert.equal(clampPlayheadTime(Number.NaN, 28), 0);
  assert.equal(resolveSceneAtTime(model.scenes, 2.5).scene?.id, "Scene01");
  assert.equal(resolveSceneAtTime(model.scenes, 12.4).scene?.id, "Scene02");
  assert.equal(resolveSceneAtTime(model.scenes, 24.0).scene?.id, "Scene03");

  // Verify scene-scoped surgical repair extraction
  assert.equal(getSceneSurgicalRepairs(criticReport, 0, "Scene01").length, 0);
  assert.equal(getSceneSurgicalRepairs(criticReport, 1, "Scene02").length, 1);
  assert.equal(getSceneSurgicalRepairs(criticReport, 2, "Scene03").length, 0);
  assert.equal(model.scenes[0].surgicalRepairs.length, 0);
  assert.equal(model.scenes[1].surgicalRepairs.length, 1);

  // Verify proxy video URLs
  assert.match(model.videoInlineUrl || "", /\/api\/download\?.*inline=1/);
  assert.match(model.videoDownloadUrl || "", /\/api\/download\?.*ext=mp4$/);

  // Render completed LiveAssemblyRoom inside AssemblyRoomPage
  const html = await renderTsxComponent("src/pages/AssemblyRoomPage.tsx", "AssemblyRoomPage", {
    episodeId: completedEpisode.id,
    episode: completedEpisode,
    criticReport,
    contactSheetUrl: scriptJson.contact_sheet_url,
    scriptJson,
    pipelineFlags: DEFAULT_FLAGS,
    loading: false,
    error: null,
    onBackToArchive: () => {},
    onRefresh: async () => {},
    onOpenLegacyWorkspace: () => {},
  });

  assert.match(html, /object-position:\s*38%\s+24%/);
  assert.match(html, /left:\s*38%.*top:\s*24%/);
  assert.match(html, /Clean Type/);
  assert.match(html, /portrait_gaze_life/);
  assert.match(html, /GATE 0\.80/);
  assert.match(html, /FIX/);
  assert.match(html, /تحميل \/ تصدير/);
});

test("live_neural_pipeline_canvas_5_sources_bus_8_exec_beziers_and_retrying_pulses", async () => {
  const pendingPitch = {
    id: "pitch-99",
    blueprint: "athar_tiktok_ar",
    pillar_tag: "decision_biases",
    title: "لماذا يستمر المدراء في تمويل مشاريع منهارة؟",
    thumbnail_concept: null,
    story_source: "دراسة الكونكورد 1976",
    angle: "انحياز التكلفة الغارقة",
    hook_3s: "لماذا يدفع الأذكياء ثمناً إضافياً لفشلهم؟",
    outro_question: "هل انسحبت يوماً قبل فوات الأوان؟",
    court_score: 9.1,
    court_reasoning: "واقعة حقيقية + صدمة معرفية",
    rejected_alternatives: [
      { title: "فكرة بديلة 1", elimination_reason: "وعظي" },
      { title: "فكرة بديلة 2", elimination_reason: "مكرر" },
    ],
    status: "pending_approval",
    rejection_note: null,
    created_at: "2026-12-13T10:30:00.000Z",
  };

  const retryingReport = {
    id: "rep-106",
    episode_number: 106,
    pitch_id: "pitch-99",
    blueprint: "athar_tiktok_ar",
    overall_passed: false,
    retries_used: 2,
    script_critic_report: {
      passed: false,
      score: 6.8,
      issues: ["Word count overflow"],
      retries_used: 2,
      word_count: 96,
    },
    code_guard_report: {
      passed: true,
      violations_found: [],
      applied_repairs_count: 1,
    },
    visual_critic_report: {
      passed: false,
      score: 6.4,
      defects: ["bad_face_crop"],
      retries_used: 1,
      vision_fallback_used: true,
    },
    applied_repairs: [
      {
        rule: "clean_typography_fallback",
        scene_index: 0,
        scene_id: "Scene01",
        detail: "Replaced low-contrast image with clean_typography",
      },
    ],
    contact_sheet_url: null,
    vision_fallback_used: true,
    created_at: "2026-12-13T11:45:00.000Z",
  };

  const telemetry = {
    editorial_brain: {
      status: "THINKING",
      pending_count: 1,
      recent_scores: [3, 4, 4, 5, 4, 5, 5],
    },
    critic_council: {
      first_pass_rate_pct: 67,
      total_reports: 6,
      first_pass_count: 4,
      triad: {
        script_critic: "failed",
        code_guard: "passed",
        visual_critic: "failed",
      },
      latest_report_at: "2026-12-13T11:45:00.000Z",
    },
    production_queue: {
      state: "LIVE",
      active_count: 1,
      github_runs_active: 1,
      db_jobs_active: 1,
      runs: [
        {
          id: 88106,
          name: "Athar Studio Cloud Render",
          status: "in_progress",
          conclusion: null,
          html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/88106",
          created_at: "2026-12-13T11:44:00.000Z",
        },
      ],
    },
    archive: {
      completed_count: 12,
      total_episodes: 13,
      next_episode_number_preview: 107,
    },
  };

  const recentEpisodes = [
    {
      id: "ep-106",
      slug: "athar-tt-106",
      platform: "tiktok",
      target_duration_sec: 28,
      file_number: 106,
      user_prompt: "التكلفة الغارقة",
      status: "rendering",
      title: "لماذا يستمر المدراء في تمويل مشاريع منهارة؟",
      caption: null,
      pinned_comment: null,
      cover_headline: null,
      script_json: { slug: "athar-tt-106", file_number: 106, scenes: [{ id: "Scene01", displayText: "x", spokenText: "x" }] },
      video_url: null,
      cover_url: null,
      actual_duration_sec: null,
      error_log: null,
      created_at: "2026-12-13T11:44:10.000Z",
    },
  ];

  const graph = buildNeuralPipelineGraph({
    telemetry,
    pendingPitch,
    latestCriticReport: retryingReport,
    recentEpisodes,
    pipelineFlags: DEFAULT_FLAGS,
    activeRuns: telemetry.production_queue.runs,
    nowMs: Date.parse("2026-12-13T11:45:30.000Z"),
  });

  // 1. Verify 5 Source Nodes + 8 Execution Nodes = 13
  assert.equal(graph.width, NEURAL_SVG_WIDTH);
  assert.equal(graph.height, NEURAL_SVG_HEIGHT);
  assert.equal(graph.sourceNodes.length, 5);
  assert.equal(graph.executionNodes.length, 8);
  assert.equal(graph.allNodes.length, 13);
  assert.equal(graph.busPorts.length, 13);

  assert.deepEqual(
    graph.sourceNodes.map((n) => n.labelAr),
    [
      "الموضوع / البذرة",
      "مصادر الوقائع (Wiki/arXiv)",
      "القائمة السوداء (Blacklist)",
      "ذاكرة آخر 15 حلقة",
      "دستور الأعمدة الـ 4",
    ],
  );
  assert.deepEqual(
    graph.executionNodes.map((n) => n.labelAr),
    [
      "صائد الوقائع",
      "محكمة الأفكار",
      "الموجّه الإخراجي",
      "حارس الصور",
      "الناقد اللغوي",
      "الحارس الهندسي",
      "الناقد البصري 3x3",
      "محرك الرندر",
    ],
  );

  // 2. Verify ALL edges are genuine Cubic Beziers & pulse states capture retrying loops
  assert.ok(graph.edges.length >= 23);
  for (const edge of graph.edges) {
    assert.match(edge.d, /^M\s+[-\d.]+\s+[-\d.]+\s+C\s+[-\d.]+/);
  }
  assert.match(buildCubicBezierPath(100, 120, 400, 240, "input_to_bus"), /^M 100 120 C /);
  assert.ok(graph.edges.some((e) => e.pulse === "active"));
  assert.ok(graph.edges.some((e) => e.pulse === "retrying"));
  assert.equal(graph.executionNodes[4].status, "retrying"); // الناقد اللغوي
  assert.equal(graph.executionNodes[6].status, "retrying"); // الناقد البصري 3x3
  assert.equal(graph.executionNodes[7].status, "running"); // محرك الرندر

  // 3. Verify Telemetry Metrics, RUN LOG, and duration calculation
  assert.equal(graph.metrics.runId, "RUN-88106");
  assert.equal(graph.metrics.pipelineState, "RETRYING");
  assert.equal(graph.metrics.retriesUsed, 2);
  assert.equal(graph.metrics.overallPassed, false);
  assert.equal(graph.metrics.visionFallbackUsed, true);
  assert.equal(graph.metrics.durationLabel, "01:30");
  assert.ok(graph.runLog.length >= 4);

  // 4. Real React render via NeuralNetworkPage -> LiveNeuralPipelineCanvas
  const html = await renderTsxComponent("src/pages/NeuralNetworkPage.tsx", "NeuralNetworkPage", {
    telemetry,
    pendingPitch,
    latestCriticReport: retryingReport,
    recentEpisodes,
    pipelineFlags: DEFAULT_FLAGS,
    activeRuns: telemetry.production_queue.runs,
    loading: false,
    error: null,
    onRefresh: async () => {},
    onSelectEpisode: () => {},
    onTriggerHunt: async () => {},
  });

  assert.match(html, /data-package-4b-host="LiveNeuralPipelineCanvas"/);
  assert.match(html, /data-component="LiveNeuralPipelineCanvas"/);
  assert.match(html, /RUN-88106/);
  assert.match(html, /Shared Context Bus/);
  assert.match(html, /الموضوع \/ البذرة/);
  assert.match(html, /صائد الوقائع/);
  assert.match(html, /الناقد البصري 3x3/);
  assert.match(html, /athar-bezier-pulse-gold/);
  assert.match(html, /athar-bezier-pulse-signal/);
  // Cluttered bottom telemetry panels & files strip must not be rendered
  assert.equal(/PIPELINE METRICS|RUN LOG|\bDISPATCH\b|RETRIES USED|vision_fallback_used/.test(html), false);
  assert.equal(/أحدث الملفات المارة عبر الشبكة/.test(html), false);
});

test("package_4b_static_hygiene_no_purple_neon_no_todo_and_valid_urls", async () => {
  const filesToCheck = [
    "src/styles/athar-theme.css",
    "src/types.ts",
    "src/App.tsx",
    "src/pages/NeuralNetworkPage.tsx",
    "src/pages/AssemblyRoomPage.tsx",
    "src/components/neural/neuralPipelineGraph.ts",
    "src/components/neural/LiveNeuralPipelineCanvas.tsx",
    "src/components/assembly/assemblyRoomModel.ts",
    "src/components/assembly/LiveAssemblyRoom.tsx",
  ];

  const forbiddenColorRe =
    /violet|purple|indigo|sky-blue|cyan|#8b5cf6|#a855f7|#6366f1|#00ffff|#0ea5e9|#38bdf8|neon/i;
  const forbiddenDebtRe = /\/\/\s*TODO|^\s*pass\s*$|@ts-ignore|@ts-expect-error/m;

  for (const rel of filesToCheck) {
    const content = await readFile(path.join(WEB_ROOT, rel), "utf8");
    assert.equal(
      forbiddenColorRe.test(content),
      false,
      `Forbidden purple/indigo/cyan/neon color found in ${rel}`,
    );
    assert.equal(
      forbiddenDebtRe.test(content),
      false,
      `Forbidden TODO/pass/@ts-ignore found in ${rel}`,
    );
  }
  assert.ok(pathToFileURL(WEB_ROOT));
});
