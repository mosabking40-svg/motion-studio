import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import {
  handlePipelineProgressRequest,
  onRequest as pipelineProgressOnRequest,
} from "../functions/api/pipeline-progress.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const { build } = require(path.join(WEB_ROOT, "node_modules/esbuild"));
const React = require(path.join(WEB_ROOT, "node_modules/react"));
const { renderToStaticMarkup } = require(path.join(WEB_ROOT, "node_modules/react-dom/server"));

let cachedUiBundle = null;
async function loadUiBundle() {
  if (cachedUiBundle) return cachedUiBundle;
  const bundled = await build({
    stdin: {
      contents: `
        export { ThoughtLine, clampElapsedSeconds, formatThoughtDuration } from "./src/components/ui/ThoughtLine";
        export { LightRays } from "./src/components/ui/LightRays";
        export { PromptBar } from "./src/components/ui/PromptBar";
        export { EpisodeTiltedResultCard } from "./src/components/ui/EpisodeTiltedResultCard";
      `,
      resolveDir: WEB_ROOT,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    define: { "import.meta.env": "{}" },
    loader: { ".css": "empty" },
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
  cachedUiBundle = mod.exports;
  return cachedUiBundle;
}

test("pillar1_pipeline_progress_merges_real_github_steps_and_supabase_telemetry_without_stale_timer", async () => {
  const nowIso = new Date().toISOString();
  const activeRunCreated = new Date(Date.now() - 18_000).toISOString();
  const oldRunCreated = "2026-12-10T10:00:00.000Z";
  const dispatchedIso = new Date(Date.now() - 25_000).toISOString();

  const jsonRes = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const env = {
    SUPABASE_URL: "https://mock-athar.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "supa-service-key",
    GITHUB_TOKEN: "ghp_live_123",
    GITHUB_OWNER: "mosabking40-svg",
    GITHUB_REPO: "motion-studio",
  };

  // 1. Live active run: merges GitHub completed/running steps + Supabase telemetry substeps (NO future unstarted steps)
  const resActive = await handlePipelineProgressRequest(
    new Request(
      `https://example.pages.dev/api/pipeline-progress?episode_id=11111111-1111-4111-8111-111111111111&dispatched_at=${encodeURIComponent(dispatchedIso)}`,
      { method: "GET" },
    ),
    env,
    async (rawUrl) => {
      const u = new URL(rawUrl);
      if (u.hostname === "mock-athar.supabase.co") {
        return jsonRes([
          {
            id: "11111111-1111-4111-8111-111111111111",
            slug: "athar-yt-104",
            platform: "youtube",
            status: "drafting",
            title: "وهم الثقة المفرطة",
            github_run_id: 5002,
            created_at: nowIso,
            script_json: {
              pipeline_telemetry: {
                events: [
                  { key: "fact_hunting", label_ar: "صيد الوقائع والتحقق من المصادر الحقيقية", status: "done" },
                  { key: "jury_selection", label_ar: "محكمة الأفكار واختيار زاوية الحلقة", status: "done" },
                  { key: "critic_audit", label_ar: "تدقيق مجلس النقّاد وإصلاح المشاهد", status: "running" },
                ],
              },
            },
          },
        ]);
      }
      if (u.pathname.endsWith("/actions/workflows/render-video.yml/runs")) {
        return jsonRes({
          workflow_runs: [
            { id: 5001, status: "completed", conclusion: "success", created_at: oldRunCreated },
            { id: 5002, status: "in_progress", conclusion: null, created_at: activeRunCreated },
          ],
        });
      }
      if (u.pathname.endsWith("/actions/runs/5002")) {
        return jsonRes({
          id: 5002,
          status: "in_progress",
          conclusion: null,
          created_at: activeRunCreated,
          run_started_at: activeRunCreated,
        });
      }
      if (u.pathname.endsWith("/actions/runs/5002/jobs")) {
        return jsonRes({
          jobs: [
            {
              name: "generate-script",
              status: "in_progress",
              steps: [
                { name: "Checkout repository", status: "completed", conclusion: "success" },
                { name: "Generate script via Gemini ListModels & sync to Supabase", status: "in_progress", conclusion: null },
                { name: "Render final MP4 video & dual A/B cover stills", status: "queued", conclusion: null },
              ],
            },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${rawUrl}`);
    },
  );

  assert.equal(resActive.status, 200);
  const bodyActive = await resActive.json();
  assert.equal(bodyActive.ok, true);
  assert.equal(bodyActive.active, true);
  assert.equal(bodyActive.status, "in_progress");
  assert.ok(bodyActive.elapsed_seconds >= 0 && bodyActive.elapsed_seconds <= 7200);
  assert.ok(bodyActive.steps.includes("صيد الوقائع والتحقق من المصادر الحقيقية"));
  assert.ok(bodyActive.steps.includes("تدقيق مجلس النقّاد وإصلاح المشاهد"));
  // Queued/unstarted Remotion render step MUST NOT leak early into steps[]
  assert.equal(
    bodyActive.steps.some((s) => s.includes("رندر الفيديو")),
    false,
  );

  // 2. Old historical run created BEFORE dispatched_at MUST NOT be matched (returns idle cleanly)
  const futureDispatched = new Date(Date.now() + 60_000).toISOString();
  const resOldFiltered = await handlePipelineProgressRequest(
    new Request(
      `https://example.pages.dev/api/pipeline-progress?dispatched_at=${encodeURIComponent(futureDispatched)}`,
      { method: "GET" },
    ),
    env,
    async (rawUrl) => {
      const u = new URL(rawUrl);
      if (u.hostname === "mock-athar.supabase.co") return jsonRes([]);
      if (u.pathname.endsWith("/actions/workflows/render-video.yml/runs")) {
        return jsonRes({
          workflow_runs: [
            { id: 1001, status: "completed", conclusion: "success", created_at: "2026-12-10T10:00:00.000Z" },
          ],
        });
      }
      return jsonRes({});
    },
  );
  const bodyIdle = await resOldFiltered.json();
  assert.equal(bodyIdle.active, false);
  assert.equal(bodyIdle.status, "idle");

  // 3. Method check via Pages onRequest wrapper
  const postRes = await pipelineProgressOnRequest({
    request: new Request("https://example.pages.dev/api/pipeline-progress", { method: "POST" }),
    env,
  });
  assert.equal(postRes.status, 405);
});

test("pillar1_thoughtline_clamps_stale_timers_and_matches_react_bits_minimal_dom", async () => {
  const { ThoughtLine, clampElapsedSeconds, formatThoughtDuration } = await loadUiBundle();

  // Never output broken multi-day timestamps like 2551m 12.1s
  assert.equal(clampElapsedSeconds(-40), 0);
  assert.equal(clampElapsedSeconds(2551 * 60 + 12.1), 7200);
  assert.equal(formatThoughtDuration(12.4), "12.4s");
  assert.equal(formatThoughtDuration(2551 * 60), "120m 00.0s");

  const html = renderToStaticMarkup(
    React.createElement(ThoughtLine, {
      working: true,
      workingLabel: "كتابة السكربت العربي",
      steps: ["صيد الوقائع والتحقق من المصادر الحقيقية", "كتابة السكربت العربي"],
      elapsedSeconds: 9.2,
    }),
  );
  assert.match(html, /thought-line__sparkle/);
  assert.match(html, /thought-line__tick/);
  assert.match(html, /thought-line__pulse/);
  assert.match(html, /9\.2s/);
  // Exact minimal UI: no outer heavy box wrapper & no future dimmed placeholder steps
  assert.equal(html.includes("athar-hardware-card"), false);
});

test("pillar2_lightrays_promptbar_and_tiltedcard_luxury_gold_and_aspect_contracts", async () => {
  const { LightRays, PromptBar, EpisodeTiltedResultCard } = await loadUiBundle();

  // 1. LightRays: zero blue atmosphere, exact #C9A86A gold
  const lrSrc = await readFile(path.join(WEB_ROOT, "src/components/ui/LightRays.tsx"), "utf8");
  assert.match(lrSrc, /atmosphere\s*=\s*0\b/);
  assert.match(lrSrc, /raysColor\s*=\s*"#C9A86A"/);
  const lrHtml = renderToStaticMarkup(React.createElement(LightRays));
  assert.match(lrHtml, /data-component="LightRays"/);

  // 2. PromptBar: Manual + Auto mode pills, TikTok 9:16 & YouTube 16:9 selector, 4 Pillars, Gold WebGL shader (zero purple)
  const pbSrc = await readFile(path.join(WEB_ROOT, "src/components/ui/PromptBar.tsx"), "utf8");
  const pbCss = await readFile(path.join(WEB_ROOT, "src/components/ui/PromptBar.css"), "utf8");
  assert.equal(/#905bff|#221153|vec3\(0\.58,\s*0\.32,\s*0\.9\)|purple|violet/i.test(pbSrc + pbCss), false);
  assert.match(pbCss, /#5A441F/);

  const pbAutoHtml = renderToStaticMarkup(
    React.createElement(PromptBar, {
      mode: "auto",
      onModeChange: () => {},
      blueprint: "athar_youtube_ar",
      onBlueprintChange: () => {},
      pillar: "auto",
      onPillarChange: () => {},
      effortIndex: 3,
      onEffortChange: () => {},
      busy: false,
      onSubmit: async () => {},
    }),
  );
  assert.match(pbAutoHtml, /موضوع من عندي/);
  assert.match(pbAutoHtml, /موضوع تلقائي/);
  assert.match(pbAutoHtml, /يوتيوب 16:9/);
  assert.match(pbAutoHtml, /أقصى عمق/);
  // Auto mode arms submit button cleanly even when textarea is empty (no disabled attribute on .pb-send)
  assert.match(pbAutoHtml, /data-testid="prompt-bar-submit"/);
  assert.equal(/<button[^>]*data-testid="prompt-bar-submit"[^>]*disabled/.test(pbAutoHtml), false);

  // 3. TiltedCard showcase: 16:9 YouTube vs 9:16 TikTok + ONLY 4 actions
  const ytHtml = renderToStaticMarkup(
    React.createElement(EpisodeTiltedResultCard, {
      episode: {
        id: "ep-yt-104",
        slug: "athar-yt-104",
        platform: "youtube",
        blueprint_id: "athar_youtube_ar",
        file_number: 104,
        title: "تأثير دانينغ كروغر",
        description: "لماذا يثق الأقل خبرة بأنفسهم أكثر؟",
        cover_url: "https://example.com/yt-cover.png",
        thumbnail_url: "https://example.com/yt-cover.png",
        video_url: "https://example.com/yt-video.mp4",
        status: "completed",
        script_json: { blueprint_id: "athar_youtube_ar", pillar_tag: "decision_biases", scenes: [] },
        created_at: "2026-12-16T08:00:00.000Z",
      },
    }),
  );
  assert.match(ytHtml, /data-aspect-ratio="16:9"/);
  assert.match(ytHtml, /يوتيوب 16:9/);
  assert.match(ytHtml, /تحميل الفيديو/);
  assert.match(ytHtml, /تحميل صورة الغلاف/);
  assert.match(ytHtml, /نسخ العنوان/);
  assert.match(ytHtml, /نسخ الوصف/);
  assert.equal(ytHtml.includes("غرفة المونتاج"), false);
  assert.equal(ytHtml.includes("فتح التفاصيل"), false);
});

test("pillar3_aggressive_ui_declutter_deleted_files_absent", async () => {
  const removedPaths = [
    "src/pages/NeuralNetworkPage.tsx",
    "src/components/neural/LiveNeuralPipelineCanvas.tsx",
    "src/components/neural/neuralPipelineGraph.ts",
    "src/pages/AssemblyRoomPage.tsx",
    "src/components/assembly/LiveAssemblyRoom.tsx",
    "src/components/TelemetryStrip.tsx",
    "src/components/EpisodeDetailDrawer.tsx",
    "src/components/ManualTopicModal.tsx",
  ];
  for (const rel of removedPaths) {
    await assert.rejects(
      () => access(path.join(WEB_ROOT, rel)),
      `Clutter file ${rel} must be deleted`,
    );
  }
});

test("pillar1_unfreeze_decision_room_overlays_and_immediate_stop", async () => {
  const { PromptBar } = await loadUiBundle();

  // 1. CSS overlay & pointer-events & dropdown clipping regression guards
  const [lightCss, promptCss, decPageSrc, archPageSrc, thoughtSrc, appSrc] = await Promise.all([
    readFile(path.join(WEB_ROOT, "src/components/ui/LightRays.css"), "utf8"),
    readFile(path.join(WEB_ROOT, "src/components/ui/PromptBar.css"), "utf8"),
    readFile(path.join(WEB_ROOT, "src/pages/DecisionRoomPage.tsx"), "utf8"),
    readFile(path.join(WEB_ROOT, "src/pages/ArchivePage.tsx"), "utf8"),
    readFile(path.join(WEB_ROOT, "src/lib/studioThoughtTrace.ts"), "utf8"),
    readFile(path.join(WEB_ROOT, "src/App.tsx"), "utf8"),
  ]);

  assert.match(lightCss, /\.light-rays-container[\s\S]*pointer-events:\s*none;/);
  assert.match(lightCss, /\.light-rays-canvas[\s\S]*pointer-events:\s*none;/);
  assert.match(promptCss, /\.prompt-bar__light[\s\S]*pointer-events:\s*none;/);
  assert.match(promptCss, /\.prompt-bar__menu[\s\S]*z-index:\s*60;/);
  assert.match(promptCss, /\.prompt-bar-wrapper[\s\S]*overflow:\s*visible;/);

  // Foreground containers sit above LightRays (z-index: 10) with explicit pointer-events-auto
  assert.match(decPageSrc, /z-10[\s\S]*pointer-events-auto|pointer-events-auto[\s\S]*z-10/);
  assert.match(archPageSrc, /z-10[\s\S]*pointer-events-auto|pointer-events-auto[\s\S]*z-10/);
  assert.match(decPageSrc, /onStop=\{onStopProduction\}/);
  assert.equal(/<button[\s\S]*disabled=\{loading\}[\s\S]*تحديث/.test(decPageSrc), false);

  // 2. While busy=true, NONE of mode/format/menu/depth/stop controls are locked disabled
  const busyHtml = renderToStaticMarkup(
    React.createElement(PromptBar, {
      value: "اختبار القفل",
      onChange: () => {},
      onSend: () => {},
      onStop: () => {},
      topicMode: "custom",
      onTopicModeChange: () => {},
      platform: "tiktok",
      onPlatformChange: () => {},
      depth: "balanced",
      onDepthChange: () => {},
      busy: true,
    }),
  );

  assert.match(busyHtml, /قيد التنفيذ/);
  assert.equal(/<button[^>]*data-testid="prompt-bar-submit"[^>]*\sdisabled/.test(busyHtml), false);
  assert.equal(/<button[^>]*\sdisabled[^>]*>[\s\S]*?موضوع من عندي/.test(busyHtml), false);
  assert.equal(/<button[^>]*\sdisabled[^>]*>[\s\S]*?موضوع تلقائي/.test(busyHtml), false);
  assert.equal(/<button[^>]*\sdisabled[^>]*>[\s\S]*?تيك توك 9:16/.test(busyHtml), false);
  assert.equal(/<button[^>]*aria-label="إدراج سياق أو موضع إنتاج"[^>]*\sdisabled/.test(busyHtml), false);

  // 3. ThoughtTrace & App unlock immediately on onStop or failed/idle progress poll (no frozen 0.3s state)
  assert.match(appSrc, /clearStoredStudioGenerationSession/);
  assert.match(appSrc, /handleStopProduction/);
  assert.match(appSrc, /AbortController/);
  assert.match(thoughtSrc, /forceUnlocked/);
});
