import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { handleDashboardRequest } from "../functions/api/editorial/dashboard.js";
import { handleApprovePitchRequest } from "../functions/api/editorial/pitches/approve.js";
import { handleRejectPitchRequest } from "../functions/api/editorial/pitches/reject.js";
import { handlePitchRequestEndpoint } from "../functions/api/editorial/pitches/request.js";
import { handleBlacklistRequest } from "../functions/api/editorial/blacklist.js";
import { handleHealthRequest } from "../functions/api/editorial/health.js";
import { handleEditorialSettingsRequest } from "../functions/api/editorial/settings.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const { build } = require(path.join(WEB_ROOT, "node_modules/esbuild"));
const React = require(path.join(WEB_ROOT, "node_modules/react"));
const { renderToStaticMarkup } = require(path.join(WEB_ROOT, "node_modules/react-dom/server"));

async function renderArchiveComponent(relEntryPath, exportName, props) {
  const entryAbs = path.join(WEB_ROOT, relEntryPath);
  const bundled = await build({
    entryPoints: [entryAbs],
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
  const Comp = mod.exports[exportName];
  assert.equal(typeof Comp, "function", `${exportName} must be exported from ${relEntryPath}`);
  return renderToStaticMarkup(React.createElement(Comp, props));
}

const TEST_ENV = {
  SUPABASE_URL: "https://mock-athar.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-key-editorial-2026",
  GITHUB_TOKEN: "ghp_MockEditorialToken1234567890",
  GITHUB_OWNER: "mosabking40-svg",
  GITHUB_REPO: "motion-studio",
};

function createEditorialMockBackend({
  githubRuns = [],
  nextEpisodeStart = 100,
  failHealth = false,
} = {}) {
  let nextEpisodeSeq = nextEpisodeStart;
  let uuidCounter = 1;
  const makeUuid = () => `aaaaaaaa-bbbb-4ccc-8ddd-${String(uuidCounter++).padStart(12, "0")}`;

  const pitches = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      blueprint: "athar_tiktok_ar",
      pillar_tag: "decision_biases",
      title: "لماذا يدفع المديرون الملايين لمشروع يعلمون أنه فاشل؟",
      thumbnail_concept: null,
      story_source: "دراسة طيران الكونكورد 1976",
      angle: "تأثير التكلفة الغارقة يحول الفشل المعلن إلى عناد مالي",
      hook_3s: "هل تعلم أن أذكى المهندسين استمروا في حرق المليارات لأنهم خجلوا من التوقف؟",
      outro_question: "هل سبق أن تمسكت بقرار خاسر فقط لأنك دفعت فيه وقتاً طويلاً؟",
      court_score: 9.2,
      court_reasoning: "تجمع بين صدمة اقتصادية موثقة وسؤال إغلاق جدلي.",
      rejected_alternatives: [
        {
          angle_id: "alt-1",
          title: "قصة عامة عن الخسارة",
          court_score: 6.4,
          elimination_reason: "طرح نظري بلا حدث واقعي محدد",
        },
        {
          angle_id: "alt-2",
          title: "نصيحة عن التخطيط",
          court_score: 5.8,
          elimination_reason: "وعظي ومكرر",
        },
        {
          angle_id: "alt-3",
          title: "قانون 48 للقوة",
          court_score: 4.1,
          elimination_reason: "كليشيه محظور",
        },
        {
          angle_id: "alt-4",
          title: "تحليل سوق قديم",
          court_score: 6.9,
          elimination_reason: "خطاف البداية بطيء",
        },
      ],
      status: "pending_approval",
      rejection_note: null,
      created_at: "2026-12-13T10:00:00.000Z",
    },
  ];

  const blacklist = [
    {
      id: "22222222-2222-4222-8222-222222222222",
      term: "روبرت غرين",
      category: "overused_author",
      active: true,
      notes: "مؤلف مكرر",
      created_at: "2026-12-12T08:00:00.000Z",
    },
  ];

  const criticReports = [
    {
      id: "33333333-3333-4333-8333-333333333331",
      episode_number: 98,
      pitch_id: null,
      blueprint: "athar_tiktok_ar",
      overall_passed: true,
      retries_used: 0,
      script_critic_report: { passed: true, score: 9.1, word_count: 74 },
      code_guard_report: { passed: true, violations_found: [] },
      visual_critic_report: { passed: true, score: 9.0, defects: [] },
      applied_repairs: [],
      contact_sheet_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/sheet-98.png",
      vision_fallback_used: false,
      created_at: "2026-12-13T09:00:00.000Z",
    },
    {
      id: "33333333-3333-4333-8333-333333333332",
      episode_number: 97,
      pitch_id: null,
      blueprint: "athar_tiktok_ar",
      overall_passed: true,
      retries_used: 1,
      script_critic_report: { passed: true, score: 8.4 },
      code_guard_report: { passed: true, violations_found: [] },
      visual_critic_report: { passed: true, score: 8.6 },
      applied_repairs: [{ rule: "word_budget", detail: "Condensed scene 4" }],
      contact_sheet_url: null,
      vision_fallback_used: true,
      created_at: "2026-12-12T09:00:00.000Z",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      episode_number: 96,
      pitch_id: null,
      blueprint: "athar_youtube_ar",
      overall_passed: false,
      retries_used: 2,
      script_critic_report: { passed: false, issues: ["Hook too slow"] },
      code_guard_report: { passed: true, violations_found: [] },
      visual_critic_report: { passed: false, defects: ["Overlap"] },
      applied_repairs: [],
      contact_sheet_url: null,
      vision_fallback_used: false,
      created_at: "2026-12-11T09:00:00.000Z",
    },
  ];

  const episodes = [
    {
      id: "44444444-4444-4444-8444-444444444498",
      slug: "athar-tt-98",
      platform: "tiktok",
      file_number: 98,
      title: "ملف التجربة الصامتة",
      user_prompt: "قصة التجربة الصامتة",
      status: "completed",
      video_url: "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-98/athar-tt-98.mp4",
      cover_url: null,
      contact_sheet_url: null,
      script_json: { slug: "athar-tt-98", file_number: 98, scenes: [] },
      created_at: "2026-12-13T09:05:00.000Z",
    },
  ];

  const studioSettings = {
    id: "default",
    channel_handle: "@.athar953",
    autopilot_auto_render: false,
    analytics_config: {
      pipeline_flags: {
        ENABLE_SCRIPT_CRITIC: true,
        ENABLE_CODE_GUARD: true,
        ENABLE_VISUAL_CRITIC: true,
        APPROVAL_MODE: "manual",
      },
    },
  };

  const githubDispatches = [];
  const githubVarUpdates = [];

  const jsonRes = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchImpl = async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const method = (init.method || "GET").toUpperCase();
    const bodyText = typeof init.body === "string" ? init.body : "";
    const parsedBody = bodyText ? JSON.parse(bodyText) : null;

    if (url.hostname === "api.github.com") {
      if (failHealth) {
        return jsonRes({ message: "Bad credentials" }, 401);
      }
      if (url.pathname.endsWith("/actions/runs")) {
        return jsonRes({ workflow_runs: githubRuns }, 200);
      }
      if (url.pathname.endsWith("/actions/workflows/render-video.yml")) {
        return jsonRes({ id: 1, name: "Athar Studio Cloud Render", state: "active" }, 200);
      }
      if (url.pathname.includes("/actions/variables")) {
        githubVarUpdates.push({ url: rawUrl, method, body: parsedBody });
        return new Response(null, { status: 204 });
      }
      if (url.pathname.endsWith("/dispatches")) {
        githubDispatches.push({ url: rawUrl, method, body: parsedBody });
        return new Response(null, { status: 204 });
      }
    }

    if (url.hostname === "mock-athar.supabase.co" && url.pathname === "/rest/v1/rpc/next_episode_number") {
      return jsonRes(nextEpisodeSeq++, 200);
    }

    if (url.hostname === "mock-athar.supabase.co" && url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      if (failHealth && table === "editorial_pitches" && url.searchParams.get("limit") === "1") {
        return jsonRes({ message: "Service unavailable" }, 503);
      }

      if (table === "editorial_pitches") {
        if (method === "GET") {
          let rows = [...pitches];
          const statusFilter = url.searchParams.get("status");
          if (statusFilter?.startsWith("eq.")) {
            rows = rows.filter((p) => p.status === statusFilter.slice(3));
          }
          const idFilter = url.searchParams.get("id");
          if (idFilter?.startsWith("eq.")) {
            rows = rows.filter((p) => p.id === idFilter.slice(3));
          }
          return jsonRes(rows.map((r) => structuredClone(r)), 200);
        }
        if (method === "PATCH") {
          const idFilter = url.searchParams.get("id") || "";
          const targetId = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
          const idx = pitches.findIndex((p) => p.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          pitches[idx] = { ...pitches[idx], ...parsedBody };
          return jsonRes([structuredClone(pitches[idx])], 200);
        }
      }

      if (table === "editorial_blacklist") {
        if (method === "GET") {
          let rows = [...blacklist];
          if (url.searchParams.get("active") === "eq.true") {
            rows = rows.filter((b) => b.active === true);
          }
          return jsonRes(rows.map((r) => structuredClone(r)), 200);
        }
        if (method === "POST") {
          const idx = blacklist.findIndex((b) => b.term === parsedBody.term);
          const nowIso = new Date().toISOString();
          let saved;
          if (idx >= 0) {
            saved = { ...blacklist[idx], ...parsedBody };
            blacklist[idx] = saved;
          } else {
            saved = { id: makeUuid(), created_at: nowIso, ...parsedBody };
            blacklist.unshift(saved);
          }
          return jsonRes([structuredClone(saved)], 201);
        }
        if (method === "DELETE") {
          const idFilter = url.searchParams.get("id") || "";
          const targetId = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
          const idx = blacklist.findIndex((b) => b.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          const [removed] = blacklist.splice(idx, 1);
          return jsonRes([structuredClone(removed)], 200);
        }
      }

      if (table === "critic_council_reports") {
        return jsonRes(criticReports.map((r) => structuredClone(r)), 200);
      }

      if (table === "episodes") {
        if (method === "GET") {
          return jsonRes(episodes.map((e) => structuredClone(e)), 200);
        }
        if (method === "POST") {
          const saved = {
            id: makeUuid(),
            created_at: new Date().toISOString(),
            ...parsedBody,
          };
          episodes.unshift(saved);
          return jsonRes([structuredClone(saved)], 201);
        }
        if (method === "PATCH") {
          const idFilter = url.searchParams.get("id") || "";
          const targetId = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
          const idx = episodes.findIndex((e) => e.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          episodes[idx] = { ...episodes[idx], ...parsedBody };
          return jsonRes([structuredClone(episodes[idx])], 200);
        }
      }

      if (table === "studio_settings") {
        if (method === "GET") {
          return jsonRes([structuredClone(studioSettings)], 200);
        }
        if (method === "POST") {
          Object.assign(studioSettings, parsedBody);
          return jsonRes([structuredClone(studioSettings)], 200);
        }
      }
    }

    throw new Error(`Unexpected URL in mock backend: ${method} ${rawUrl}`);
  };

  return {
    fetchImpl,
    pitches,
    blacklist,
    criticReports,
    episodes,
    studioSettings,
    githubDispatches,
    githubVarUpdates,
  };
}

test("editorial_cloudflare_functions_zero_node_imports_and_json_errors", async () => {
  const editorialDir = path.join(WEB_ROOT, "functions", "api", "editorial");
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    const out = [];
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...(await walk(full)));
      else if (ent.name.endsWith(".js")) out.push(full);
    }
    return out;
  }

  const files = await walk(editorialDir);
  files.push(path.join(WEB_ROOT, "_shared", "editorial-helpers.js"));
  assert.ok(files.length >= 8);

  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
  const nodeBuiltinRe = /^(?:node:|fs|path|child_process|os|crypto|http|https|stream|util|zlib|net|tls)(?:\/|$)/;

  for (const file of files) {
    const src = await readFile(file, "utf8");
    for (const match of src.matchAll(importRe)) {
      const spec = match[1] || match[2] || "";
      assert.equal(nodeBuiltinRe.test(spec), false, `Forbidden Node import ${spec} in ${file}`);
    }
  }

  // Verify onRequest returns valid JSON (never <!DOCTYPE) even on unexpected exceptions
  const { onRequest: dashOnReq } = await import("../functions/api/editorial/dashboard.js");
  const throwingRes = await dashOnReq({
    request: new Request("https://example.pages.dev/api/editorial/dashboard", { method: "GET" }),
    env: null,
  });
  // Unconfigured env returns 503 JSON, never HTML
  assert.match(throwingRes.headers.get("content-type") || "", /application\/json/i);
  const body = await throwingRes.json();
  assert.equal(body.ok, false);
});

test("dashboard_telemetry_aggregation_and_contact_sheet_merge", async () => {
  const backend = createEditorialMockBackend({
    githubRuns: [{ id: 501, name: "Render", status: "in_progress", html_url: "https://github.com/run/501" }],
  });

  const res = await handleDashboardRequest(
    new Request("https://example.pages.dev/api/editorial/dashboard", { method: "GET" }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);

  // 1 out of 3 critic_council_reports passed on first pass (overall_passed === true && retries_used === 0) => 33%
  assert.equal(data.telemetry.critic_council.first_pass_rate_pct, 33);
  assert.equal(data.telemetry.critic_council.total_reports, 3);
  assert.deepEqual(data.telemetry.critic_council.triad, {
    script_critic: "passed",
    code_guard: "passed",
    visual_critic: "passed",
  });

  assert.equal(data.telemetry.editorial_brain.status, "THINKING");
  assert.equal(data.telemetry.production_queue.state, "LIVE");
  assert.equal(data.telemetry.production_queue.active_count, 1);
  assert.equal(data.telemetry.archive.completed_count, 1);
  assert.equal(data.telemetry.archive.next_episode_number_preview, 99);

  // Episode #98 gets merged with critic_council_reports #98 contact_sheet_url + normalized archive fields
  assert.equal(data.episodes[0].file_number, 98);
  assert.equal(data.episodes[0].episode_number, 98);
  assert.equal(data.episodes[0].blueprint_id, "athar_tiktok_ar");
  assert.match(data.episodes[0].contact_sheet_url, /sheet-98\.png/);
  assert.equal(data.episodes[0].critic_report.id, "33333333-3333-4333-8333-333333333331");
});

test("approve_reject_request_and_flags_dispatch_flow", async () => {
  const backend = createEditorialMockBackend({ nextEpisodeStart: 105 });

  // 1. Approve pitch #1 -> updates status='approved', creates episode #105, dispatches workflow with flags
  const approveRes = await handleApprovePitchRequest(
    new Request("https://example.pages.dev/api/editorial/pitches/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pitch_id: "11111111-1111-4111-8111-111111111111",
        flags: {
          ENABLE_SCRIPT_CRITIC: true,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: false,
          APPROVAL_MODE: "manual",
        },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(approveRes.status, 200);
  const approveData = await approveRes.json();
  assert.equal(approveData.ok, true);
  assert.equal(approveData.pitch.status, "approved");
  assert.equal(approveData.episode.file_number, 105);
  assert.equal(approveData.dispatch_payload.inputs.mode, "full_auto");
  assert.equal(approveData.dispatch_payload.flags.ENABLE_VISUAL_CRITIC, false);
  assert.equal(backend.githubDispatches.length, 1);
  assert.equal(backend.githubVarUpdates.length, 4);

  // 2. Reject without rejection_note -> 400 JSON
  const badReject = await handleRejectPitchRequest(
    new Request("https://example.pages.dev/api/editorial/pitches/reject", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pitch_id: "11111111-1111-4111-8111-111111111111", rejection_note: "   " }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(badReject.status, 400);

  // 3. Reject with note -> persists rejection_note & triggers fresh hunt run
  const rejectRes = await handleRejectPitchRequest(
    new Request("https://example.pages.dev/api/editorial/pitches/reject", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pitch_id: "11111111-1111-4111-8111-111111111111",
        rejection_note: "مكرر — نريد قصة أحدث",
        flags: {
          ENABLE_SCRIPT_CRITIC: true,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: true,
          APPROVAL_MODE: "manual",
        },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(rejectRes.status, 200);
  const rejectData = await rejectRes.json();
  assert.equal(rejectData.ok, true);
  assert.equal(rejectData.pitch.status, "rejected");
  assert.equal(rejectData.pitch.rejection_note, "مكرر — نريد قصة أحدث");
  assert.equal(rejectData.hunt_triggered, true);
  assert.equal(rejectData.dispatch_payload.inputs.mode, "generate_script_only");

  // 4. Manual topic request -> creates episode #106 & dispatches full_auto
  const manualRes = await handlePitchRequestEndpoint(
    new Request("https://example.pages.dev/api/editorial/pitches/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "manual_topic",
        blueprint: "athar_youtube_ar",
        pillar_tag: "money_psychology",
        topic: "كيف خدع احتكار الألماس العالم لقرن كامل؟",
        flags: {
          ENABLE_SCRIPT_CRITIC: true,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: true,
          APPROVAL_MODE: "auto",
        },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(manualRes.status, 200);
  const manualData = await manualRes.json();
  assert.equal(manualData.ok, true);
  assert.equal(manualData.episode.file_number, 106);
  assert.equal(manualData.episode.platform, "youtube");
  assert.equal(manualData.dispatch_payload.inputs.mode, "full_auto");
});

test("blacklist_crud_and_settings_and_real_health_check", async () => {
  const backend = createEditorialMockBackend();

  // GET blacklist
  const getRes = await handleBlacklistRequest(
    new Request("https://example.pages.dev/api/editorial/blacklist", { method: "GET" }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(getRes.status, 200);
  assert.equal((await getRes.json()).items.length, 1);

  // POST new term
  const postRes = await handleBlacklistRequest(
    new Request("https://example.pages.dev/api/editorial/blacklist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term: "قانون الجذب", category: "canned_cliche", notes: "مستهلك" }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(postRes.status, 200);
  const created = (await postRes.json()).item;
  assert.equal(created.term, "قانون الجذب");
  assert.equal(backend.blacklist.length, 2);

  // DELETE term
  const delRes = await handleBlacklistRequest(
    new Request(`https://example.pages.dev/api/editorial/blacklist?id=${created.id}`, {
      method: "DELETE",
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(delRes.status, 200);
  assert.equal(backend.blacklist.length, 1);

  // Settings POST + GET
  const setRes = await handleEditorialSettingsRequest(
    new Request("https://example.pages.dev/api/editorial/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        flags: {
          ENABLE_SCRIPT_CRITIC: false,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: true,
          APPROVAL_MODE: "auto",
        },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(setRes.status, 200);
  const setJson = await setRes.json();
  assert.equal(setJson.flags.ENABLE_SCRIPT_CRITIC, false);
  assert.equal(setJson.flags.APPROVAL_MODE, "auto");

  // Health connected vs failing (must NOT fake green)
  const healthyRes = await handleHealthRequest(
    new Request("https://example.pages.dev/api/editorial/health", { method: "GET" }),
    TEST_ENV,
    backend.fetchImpl,
  );
  const healthyData = await healthyRes.json();
  assert.equal(healthyData.ok, true);
  assert.equal(healthyData.supabase.status, "connected");
  assert.equal(healthyData.github_actions.status, "connected");

  const failingBackend = createEditorialMockBackend({ failHealth: true });
  const unhealthyRes = await handleHealthRequest(
    new Request("https://example.pages.dev/api/editorial/health", { method: "GET" }),
    TEST_ENV,
    failingBackend.fetchImpl,
  );
  const unhealthyData = await unhealthyRes.json();
  assert.equal(unhealthyData.ok, false);
  assert.equal(unhealthyData.supabase.status, "error");
  assert.equal(unhealthyData.github_actions.status, "error");
});

test("design_system_ui_states_dotmatrix_and_4b_contracts_integrity", async () => {
  const themeCss = await readFile(path.join(WEB_ROOT, "src/styles/athar-theme.css"), "utf8");
  const dotMatrixSrc = await readFile(path.join(WEB_ROOT, "src/components/icons/DotMatrixIcons.tsx"), "utf8");
  const telemetrySrc = await readFile(path.join(WEB_ROOT, "src/components/TelemetryStrip.tsx"), "utf8");
  const heroSrc = await readFile(path.join(WEB_ROOT, "src/components/ApprovalHeroCard.tsx"), "utf8");
  const contractsSrc = await readFile(path.join(WEB_ROOT, "src/types/atharStudio.ts"), "utf8");
  const neuralPageSrc = await readFile(path.join(WEB_ROOT, "src/pages/NeuralNetworkPage.tsx"), "utf8");
  const assemblyPageSrc = await readFile(path.join(WEB_ROOT, "src/pages/AssemblyRoomPage.tsx"), "utf8");

  // 1. Strict palette & zero forbidden colors or TODO/@ts-ignore
  assert.match(themeCss, /#0A0B0D/i);
  assert.match(themeCss, /#C9A86A/i);
  assert.match(themeCss, /#E04F33/i);
  assert.match(themeCss, /\.athar-hardware-card/);
  assert.match(themeCss, /\.athar-film-grain/);

  const filesToAudit = [
    themeCss,
    dotMatrixSrc,
    telemetrySrc,
    heroSrc,
    contractsSrc,
    neuralPageSrc,
    assemblyPageSrc,
  ];
  for (const src of filesToAudit) {
    assert.equal(/violet|purple|#8b5cf6|#a855f7|#00ffff|neon/i.test(src), false, "Forbidden purple/cyan color detected");
    assert.equal(/\/\/\s*TODO|@ts-ignore|@ts-expect-error/.test(src), false, "Forbidden TODO or ts-ignore detected");
  }

  // 2. Zero Lucide icons inside the 4 Telemetry Strip cards
  assert.equal(/lucide-react/.test(telemetrySrc), false, "TelemetryStrip must use custom DotMatrixIcons only, zero lucide-react");
  for (const symbol of [
    "DotMatrixBrainIcon",
    "DotMatrixCouncilIcon",
    "DotMatrixQueueIcon",
    "DotMatrixArchiveIcon",
    "MicroLedDot",
    "DotMatrixSparkline",
    "DotMatrixCounter",
  ]) {
    assert.match(dotMatrixSrc, new RegExp(`export\\s+const\\s+${symbol}\\b`));
  }

  // 3. All 4 UI states in ApprovalHeroCard
  assert.match(heroSrc, /athar-skeleton/);
  assert.match(heroSrc, /إعادة المحاولة/);
  assert.match(heroSrc, /لا توجد فكرة بانتظار القرار حالياً/);
  assert.match(heroSrc, /اطلب فكرة جديدة الآن/);
  assert.match(heroSrc, /اعتماد وبدء الإنتاج/);
  assert.match(heroSrc, /رفض وهات بديلاً/);
  assert.match(heroSrc, /لماذا فازت على 4 أفكار أخرى؟/);

  // 4. Package 4B contracts & mount hosts
  assert.match(contractsSrc, /export\s+interface\s+LiveNeuralPipelineCanvasProps/);
  assert.match(contractsSrc, /export\s+interface\s+LiveAssemblyRoomProps/);
  assert.match(neuralPageSrc, /data-package-4b-host="LiveNeuralPipelineCanvas"/);
  assert.match(assemblyPageSrc, /data-package-4b-host="LiveAssemblyRoom"/);
});

test("workflow_dispatch_contract_aligns_1_to_1_with_render_video_yml", async () => {
  const workflowSrc = await readFile(
    path.resolve(WEB_ROOT, "..", ".github", "workflows", "render-video.yml"),
    "utf8",
  );
  const onSection = workflowSrc.split(/\bon:\s*\n/)[1]?.split(/\nenv:/)[0] || "";
  assert.equal(/^\s{2}push:/m.test(onSection), false, "render-video.yml on: must NOT contain push trigger");
  const inputsSection = onSection.split(/\bworkflow_dispatch:\s*\n\s*inputs:\s*\n/)[1] || "";
  assert.ok(inputsSection.length > 0, "workflow_dispatch.inputs section missing from render-video.yml");

  const declaredInputs = new Set();
  for (const match of inputsSection.matchAll(/^\s{6}([a-zA-Z0-9_]+):/gm)) {
    declaredInputs.add(match[1]);
  }
  assert.ok(declaredInputs.size > 0 && declaredInputs.size <= 10, `Expected 1..10 inputs, found ${declaredInputs.size}`);
  for (const reqKey of [
    "episode_id",
    "mode",
    "child_episode_ids",
    "blueprint",
    "pillar_tag",
    "approval_mode",
    "enable_script_critic",
    "enable_code_guard",
    "enable_visual_critic",
    "hunt_only",
  ]) {
    assert.equal(declaredInputs.has(reqKey), true, `Missing workflow_dispatch input '${reqKey}'`);
  }

  const backend = createEditorialMockBackend({ nextEpisodeStart: 201 });

  // 1. Fresh pitch hunt with manual approval ON
  const huntManualRes = await handlePitchRequestEndpoint(
    new Request("https://example.pages.dev/api/editorial/pitches/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "request_pitch",
        blueprint: "athar_tiktok_ar",
        pillar_tag: "rare_cases",
        flags: { APPROVAL_MODE: "manual", ENABLE_SCRIPT_CRITIC: true, ENABLE_CODE_GUARD: true, ENABLE_VISUAL_CRITIC: true },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(huntManualRes.status, 200);
  const huntManualData = await huntManualRes.json();
  assert.equal(huntManualData.dispatch_payload.inputs.mode, "generate_script_only");
  assert.equal(huntManualData.dispatch_payload.inputs.approval_mode, "manual");
  assert.equal(huntManualData.dispatch_payload.inputs.hunt_only, "true");

  // 2. Fresh pitch hunt with manual approval OFF (auto)
  const huntAutoRes = await handlePitchRequestEndpoint(
    new Request("https://example.pages.dev/api/editorial/pitches/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "request_pitch",
        blueprint: "athar_tiktok_ar",
        flags: { APPROVAL_MODE: "auto", ENABLE_SCRIPT_CRITIC: false },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(huntAutoRes.status, 200);
  const huntAutoData = await huntAutoRes.json();
  assert.equal(huntAutoData.dispatch_payload.inputs.mode, "full_auto");
  assert.equal(huntAutoData.dispatch_payload.inputs.approval_mode, "auto");
  assert.equal(huntAutoData.dispatch_payload.inputs.hunt_only, "false");
  assert.equal(huntAutoData.dispatch_payload.inputs.enable_script_critic, "false");

  // 3. Approve + Reject + Manual topic dispatches
  const appRes = await handleApprovePitchRequest(
    new Request("https://example.pages.dev/api/editorial/pitches/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pitch_id: "11111111-1111-4111-8111-111111111111" }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  const appData = await appRes.json();
  assert.equal(appData.dispatch_payload.inputs.mode, "full_auto");
  assert.equal(appData.dispatch_payload.inputs.hunt_only, "false");

  const rejRes = await handleRejectPitchRequest(
    new Request("https://example.pages.dev/api/editorial/pitches/reject", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pitch_id: "11111111-1111-4111-8111-111111111111",
        rejection_note: "قصة مكررة",
        flags: { APPROVAL_MODE: "manual" },
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  const rejData = await rejRes.json();
  assert.equal(rejData.dispatch_payload.inputs.mode, "generate_script_only");
  assert.equal(rejData.dispatch_payload.inputs.hunt_only, "true");

  const manRes = await handlePitchRequestEndpoint(
    new Request("https://example.pages.dev/api/editorial/pitches/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "manual_topic",
        blueprint: "athar_youtube_ar",
        topic: "قصة احتكار المصابيح الكهربائية في العالم",
      }),
    }),
    TEST_ENV,
    backend.fetchImpl,
  );
  const manData = await manRes.json();
  assert.equal(manData.dispatch_payload.inputs.mode, "full_auto");
  assert.equal(manData.dispatch_payload.inputs.hunt_only, "false");

  assert.equal(backend.githubDispatches.length, 5);
  for (const dispatch of backend.githubDispatches) {
    const sentInputs = dispatch.body?.inputs || {};
    for (const key of Object.keys(sentInputs)) {
      assert.equal(
        declaredInputs.has(key),
        true,
        `Undeclared workflow_dispatch input key '${key}' emitted in payload`,
      );
      assert.equal(
        typeof sentInputs[key],
        "string",
        `workflow_dispatch input '${key}' must be serialized as string`,
      );
    }
  }
});

test("dashboard_normalizes_legacy_and_new_episodes_without_hiding_completed_videos", async () => {
  const backend = createEditorialMockBackend();
  backend.episodes.splice(
    0,
    backend.episodes.length,
    // 1. Newly rendered episode with explicit thumbnail_url & description
    {
      id: "ep-new-101",
      slug: "athar-tt-new101",
      platform: "tiktok",
      file_number: 101,
      title: "لماذا تخدعك الوعود السريعة؟",
      description: "وصف نشر جاهز عن الانحياز اللحظي #أثر #علم_النفس",
      thumbnail_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/new101-cover.png",
      video_url: "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-new101/athar-tt-new101.mp4",
      status: "completed",
      script_json: { slug: "athar-tt-new101", scenes: [] },
      created_at: "2026-12-14T18:00:00.000Z",
    },
    // 2. Legacy episode with status='ready', topic, youtube_description, poster_url, mp4_url
    {
      id: "ep-legacy-ready",
      slug: "athar-yt-legacy1",
      platform: "youtube",
      topic: "قصة احتكار المصابيح الكهربائية",
      youtube_description: "قصة كارتل فيبوس وكيف تغير العالم الصناعي #أثر",
      poster_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/legacy1-poster.jpg",
      mp4_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/legacy1.mp4",
      status: "ready",
      user_prompt: "autopilot",
      script_json: { slug: "athar-yt-legacy1", blueprint_id: "athar_youtube_ar", scenes: [] },
      created_at: "2026-12-13T18:00:00.000Z",
    },
    // 3. Legacy episode with status='done', storyboard image, summary fallback, render_url
    {
      id: "ep-legacy-done",
      slug: "athar-tt-legacy2",
      platform: "tiktok",
      title: null,
      user_prompt: "تأثير بنجامين فرانكلين",
      summary: "اطلب معروفاً صغيراً لتكسب احترام خصمك.",
      render_url: "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-legacy2/athar-tt-legacy2.mp4",
      status: "done",
      storyboard: [
        { id: "Scene01", mediaUrl: "https://images.example.com/franklin-scene1.jpg", displayText: "تجربة نفسية غريبة" },
      ],
      script_json: { slug: "athar-tt-legacy2", scenes: [] },
      created_at: "2026-12-12T18:00:00.000Z",
    },
    // 4. Legacy episode with status='published' & generated description from scenes
    {
      id: "ep-legacy-pub",
      slug: "athar-tt-legacy3",
      platform: "tiktok",
      title: "فخ الإجماع الصامت",
      video_url: "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-legacy3/athar-tt-legacy3.mp4",
      status: "published",
      script_json: {
        slug: "athar-tt-legacy3",
        book_title_ar: "علم النفس الاجتماعي",
        scenes: [{ id: "Scene01", displayText: "لماذا يصمت الجميع أمام القرار الخاطئ؟" }],
      },
      created_at: "2026-12-11T18:00:00.000Z",
    },
    // 5. Currently rendering episode (must stay visible as 'rendering' with no lost metadata)
    {
      id: "ep-rendering-102",
      slug: "athar-tt-102",
      platform: "tiktok",
      file_number: 102,
      title: "حلقة قيد الرندر حالياً",
      user_prompt: "وهم السيطرة",
      status: "rendering",
      script_json: { slug: "athar-tt-102", scenes: [] },
      created_at: "2026-12-14T19:00:00.000Z",
    },
  );

  const res = await handleDashboardRequest(
    new Request("https://example.pages.dev/api/editorial/dashboard", { method: "GET" }),
    TEST_ENV,
    backend.fetchImpl,
  );
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.episodes.length, 5);
  assert.equal(data.telemetry.archive.completed_count, 4);
  assert.equal(data.telemetry.production_queue.db_jobs_active, 1);

  const [epNew, epReady, epDone, epPub, epRendering] = data.episodes;
  assert.equal(epNew.status, "completed");
  assert.equal(epNew.title, "لماذا تخدعك الوعود السريعة؟");
  assert.match(epNew.description, /وصف نشر جاهز/);
  assert.match(epNew.thumbnail_url, /new101-cover\.png/);
  assert.match(epNew.video_url, /athar-tt-new101\.mp4/);

  assert.equal(epReady.status, "completed");
  assert.equal(epReady.title, "قصة احتكار المصابيح الكهربائية");
  assert.match(epReady.description, /كارتل فيبوس/);
  assert.match(epReady.thumbnail_url, /legacy1-poster\.jpg/);
  assert.match(epReady.video_url, /legacy1\.mp4/);

  assert.equal(epDone.status, "completed");
  assert.equal(epDone.title, "تأثير بنجامين فرانكلين");
  assert.match(epDone.description, /معروفاً صغيراً/);
  assert.equal(epDone.thumbnail_url, "https://images.example.com/franklin-scene1.jpg");
  assert.match(epDone.video_url, /athar-tt-legacy2\.mp4/);

  assert.equal(epPub.status, "completed");
  assert.match(epPub.description, /لماذا يصمت الجميع/);
  assert.match(epPub.description, /#أثر/);

  assert.equal(epRendering.status, "rendering");
});

test("archive_page_and_drawer_render_thumbnail_title_copyable_description_and_mp4_download", async () => {
  const episodes = [
    {
      id: "ep-arch-1",
      slug: "athar-tt-arch1",
      platform: "tiktok",
      file_number: 108,
      title: "فخ التفاوض الصامت",
      description: "لماذا يخسر من يتكلم أولاً في أي صفقة؟\n\n#أثر #التفاوض",
      caption: "لماذا يخسر من يتكلم أولاً في أي صفقة؟\n\n#أثر #التفاوض",
      pinned_comment: "ما أصعب موقف تفاوضي واجهته؟",
      cover_headline: "قوة الصمت",
      thumbnail_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/arch1-cover.png",
      cover_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/arch1-cover.png",
      video_url: "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-athar-tt-arch1/athar-tt-arch1.mp4",
      status: "completed",
      script_json: {
        slug: "athar-tt-arch1",
        blueprint_id: "athar_tiktok_ar",
        scenes: [{ id: "Scene01", displayText: "في لحظة الصمت ينكشف الطرف الأضعف." }],
      },
      user_prompt: "فخ التفاوض الصامت",
      actual_duration_sec: 30,
      error_log: null,
      created_at: "2026-12-14T18:30:00.000Z",
    },
    {
      id: "ep-arch-2",
      slug: "athar-yt-arch2",
      platform: "youtube",
      file_number: 109,
      title: "حلقة بدون صورة مع فيديو مباشر",
      description: "وصف لحلقة قديمة تعتمد على الفيديو الاحتياطي.",
      caption: null,
      pinned_comment: null,
      cover_headline: null,
      cover_url: null,
      thumbnail_url: null,
      video_url: "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/arch2.mp4",
      status: "ready",
      raw_status: "ready",
      script_json: { slug: "athar-yt-arch2", blueprint_id: "athar_youtube_ar", scenes: [] },
      user_prompt: "حلقة قديمة",
      actual_duration_sec: 240,
      error_log: null,
      created_at: "2026-12-14T17:30:00.000Z",
    },
    {
      id: "ep-arch-3",
      slug: "athar-tt-arch3",
      platform: "tiktok",
      file_number: 110,
      title: "حلقة قيد المعالجة",
      description: null,
      caption: null,
      pinned_comment: null,
      cover_headline: null,
      cover_url: null,
      thumbnail_url: null,
      video_url: null,
      status: "rendering",
      script_json: { slug: "athar-tt-arch3", blueprint_id: "athar_tiktok_ar", scenes: [] },
      user_prompt: "تأثير الهالة",
      actual_duration_sec: null,
      error_log: null,
      created_at: "2026-12-14T19:00:00.000Z",
    },
    {
      id: "ep-arch-4-failed",
      slug: "athar-tt-1a276406c95-d5d8",
      platform: "tiktok",
      file_number: null,
      title: "athar-tt-1a276406c95-d5d8",
      description: null,
      caption: null,
      pinned_comment: null,
      cover_headline: null,
      cover_url: null,
      thumbnail_url: null,
      video_url: null,
      status: "failed",
      raw_status: "failed",
      script_json: { slug: "athar-tt-1a276406c95-d5d8", blueprint_id: "athar_tiktok_ar", scenes: [] },
      user_prompt: "athar-tt-1a276406c95-d5d8",
      actual_duration_sec: null,
      error_log: "Script validation error",
      created_at: "2026-12-14T16:00:00.000Z",
    },
  ];

  const archiveHtml = await renderArchiveComponent("src/pages/ArchivePage.tsx", "ArchivePage", {
    episodes,
    criticReports: [],
    loading: false,
    onRefresh: async () => {},
    onOpenAssemblyRoom: () => {},
  });

  // 1. Featured single newest completed hero + grouped older vault folder + isolated incomplete drawer
  assert.match(archiveHtml, /data-archive-role="hero-featured"/);
  assert.match(archiveHtml, /أحدث حلقة مكتملة/);
  assert.match(archiveHtml, /data-archive-role="vault-folder"/);
  assert.match(archiveHtml, /مجلد الحلقات السابقة/);
  assert.match(archiveHtml, /data-archive-role="incomplete-drawer"/);
  assert.match(archiveHtml, /محاولات قيد التحضير \/ متوقفة/);
  assert.match(archiveHtml, /aria-expanded="false"/);
  // Failed slug-only rows are isolated out of main grid (hidden until drawer is expanded)
  assert.equal(archiveHtml.includes("athar-tt-1a276406c95-d5d8"), false);

  // 2. Thumbnail image + <video preload="metadata"> fallback + rendering indicator + file badges
  assert.match(archiveHtml, /<img[^>]+arch1-cover\.png/);
  assert.match(archiveHtml, /<video[^>]+src="[^"]*arch2\.mp4"[^>]+preload="metadata"/);
  assert.match(archiveHtml, /جاري الرندر/);
  assert.match(archiveHtml, /ملف أثر #108/);
  assert.match(archiveHtml, /9:16/);
  assert.match(archiveHtml, /16:9/);

  // 3. Title + copyable title button + description + copyable description button
  assert.match(archiveHtml, /فخ التفاوض الصامت/);
  assert.match(archiveHtml, /نسخ العنوان/);
  assert.match(archiveHtml, /لماذا يخسر من يتكلم أولاً في أي صفقة؟/);
  assert.match(archiveHtml, /نسخ الوصف/);

  // 4. Direct MP4 download button routed through /api/download for both hero and older completed video
  assert.match(archiveHtml, /href="\/api\/download\?url=[^"]*athar-tt-arch1\.mp4[^"]*ext=mp4"/);
  assert.match(archiveHtml, /href="\/api\/download\?url=[^"]*arch2\.mp4[^"]*ext=mp4"/);
  assert.match(archiveHtml, /تحميل الفيديو/);

  // 5. EpisodeDetailDrawer renders full copyable description, title copy, and MP4 download
  const drawerHtml = await renderArchiveComponent(
    "src/components/EpisodeDetailDrawer.tsx",
    "EpisodeDetailDrawer",
    {
      episode: episodes[0],
      criticReport: null,
      onClose: () => {},
      onOpenAssemblyRoom: () => {},
    },
  );
  assert.match(drawerHtml, /فخ التفاوض الصامت/);
  assert.match(drawerHtml, /نسخ العنوان/);
  assert.match(drawerHtml, /الوصف الكامل للنشر/);
  assert.match(drawerHtml, /لماذا يخسر من يتكلم أولاً في أي صفقة؟/);
  assert.match(drawerHtml, /نسخ الوصف/);
  assert.match(drawerHtml, /ما أصعب موقف تفاوضي واجهته؟/);
  assert.match(drawerHtml, /href="\/api\/download\?url=[^"]*athar-tt-arch1\.mp4[^"]*ext=mp4"/);
  assert.match(drawerHtml, /تحميل الفيديو/);

  // 6. Palette & debt hygiene on modified archive UI files
  for (const rel of [
    "src/pages/ArchivePage.tsx",
    "src/components/EpisodeDetailDrawer.tsx",
    "src/lib/archiveHelpers.ts",
  ]) {
    const src = await readFile(path.join(WEB_ROOT, rel), "utf8");
    assert.equal(/violet|purple|#8b5cf6|#a855f7|#00ffff|neon/i.test(src), false, `Forbidden color in ${rel}`);
    assert.equal(/\/\/\s*TODO|@ts-ignore|@ts-expect-error/.test(src), false, `Forbidden TODO/@ts-ignore in ${rel}`);
  }
});

test("thoughtline_rtl_component_and_live_studio_trace_integration", async () => {
  const { deriveStudioThoughtTraceState, ATHAR_PRODUCTION_STEPS } = await (async () => {
    const entryAbs = path.join(WEB_ROOT, "src/lib/studioThoughtTrace.ts");
    const bundled = await build({
      entryPoints: [entryAbs],
      bundle: true,
      write: false,
      format: "cjs",
      platform: "node",
      nodePaths: [path.join(WEB_ROOT, "node_modules")],
    });
    const mod = { exports: {} };
    const fn = new Function("require", "module", "exports", bundled.outputFiles[0].text);
    fn(require, mod, mod.exports);
    return mod.exports;
  })();

  assert.equal(ATHAR_PRODUCTION_STEPS.length, 6);
  assert.equal(ATHAR_PRODUCTION_STEPS[0], "إرسال الطلب إلى محرك أثر السحابي");
  assert.equal(ATHAR_PRODUCTION_STEPS[5], "رفع الفيديو وحفظه في أرشيف أثر");

  // 1. Live active studio trace via real dashboard payload
  const activeTrace = deriveStudioThoughtTraceState({
    sessionTrace: {
      action: "manual",
      topicLabel: "فقاعة التوليب 1637",
      episodeId: "ep-live-1",
      startedAt: Date.now() - 8500,
    },
    submittingAction: null,
    dashboard: {
      ok: true,
      pending_pitch: null,
      channel_handle: "@.athar953",
      pipeline_flags: {
        ENABLE_SCRIPT_CRITIC: true,
        ENABLE_CODE_GUARD: true,
        ENABLE_VISUAL_CRITIC: true,
        APPROVAL_MODE: "manual",
      },
      critic_reports: [],
      episodes: [
        {
          id: "ep-live-1",
          slug: "athar-tt-live-1",
          platform: "tiktok",
          status: "rendering",
          raw_status: "rendering",
          title: "فقاعة التوليب 1637",
          script_json: {
            slug: "athar-tt-live-1",
            scenes: [{ id: "Scene01", displayText: "تجربة" }],
            critic_council_report: { passed: true },
          },
          created_at: new Date().toISOString(),
        },
      ],
      telemetry: {
        editorial_brain: { status: "READY", pending_count: 0, recent_scores: [4] },
        critic_council: {
          first_pass_rate_pct: 100,
          total_reports: 1,
          first_pass_count: 1,
          triad: { script_critic: "passed", code_guard: "passed", visual_critic: "passed" },
          latest_report_at: null,
        },
        production_queue: {
          state: "LIVE",
          active_count: 1,
          github_runs_active: 1,
          db_jobs_active: 1,
          runs: [
            {
              id: 991,
              name: "Athar Studio Cloud Render",
              status: "in_progress",
              conclusion: null,
              html_url: null,
              created_at: new Date().toISOString(),
              jobs: [
                {
                  name: "render",
                  status: "in_progress",
                  conclusion: null,
                  steps: [
                    { name: "Render final MP4 video & dual A/B cover stills", status: "in_progress", conclusion: null },
                  ],
                },
              ],
            },
          ],
        },
        archive: { completed_count: 1, total_episodes: 2, next_episode_number_preview: 103 },
      },
    },
  });

  assert.equal(activeTrace.visible, true);
  assert.equal(activeTrace.working, true);
  assert.equal(activeTrace.activeStepIndex, 4);

  // 2. Render ThoughtLine inside DecisionRoomPage cleanly in SSR
  const decisionHtml = await renderArchiveComponent("src/pages/DecisionRoomPage.tsx", "DecisionRoomPage", {
    telemetry: null,
    pendingPitch: null,
    loading: false,
    error: null,
    submittingAction: null,
    actionNotice: null,
    actionError: null,
    thoughtTrace: activeTrace,
    onNavigateArchive: () => {},
    onNavigateEngine: () => {},
    onDismissNotice: () => {},
    onDismissError: () => {},
    onRefresh: async () => {},
    onApprovePitch: async () => {},
    onRejectPitch: async () => {},
    onRequestNewPitch: async () => {},
    onDispatchManualTopic: async () => {},
  });

  assert.match(decisionHtml, /data-component="ThoughtLine"/);
  assert.match(decisionHtml, /data-working="true"/);
  assert.match(decisionHtml, /إرسال الطلب إلى محرك أثر السحابي/);
  assert.match(decisionHtml, /تجميع المشاهد والرندر السحابي للفيديو/);
  assert.match(decisionHtml, /tl-dot-pulse/);
  assert.match(decisionHtml, /tl-timer/);

  // 3. Settled completion CTA + Error state CTA
  const settledHtml = await renderArchiveComponent("src/pages/DecisionRoomPage.tsx", "DecisionRoomPage", {
    telemetry: null,
    pendingPitch: null,
    loading: false,
    error: null,
    submittingAction: null,
    actionNotice: null,
    actionError: null,
    thoughtTrace: {
      ...activeTrace,
      working: false,
      activeStepIndex: 6,
      statusTone: "gold",
      doneLabel: "اكتمل إنتاج الحلقة خلال",
      elapsedSeconds: 42.3,
    },
    onNavigateArchive: () => {},
    onNavigateEngine: () => {},
    onDismissNotice: () => {},
    onDismissError: () => {},
    onRefresh: async () => {},
    onApprovePitch: async () => {},
    onRejectPitch: async () => {},
    onRequestNewPitch: async () => {},
    onDispatchManualTopic: async () => {},
  });
  assert.match(settledHtml, /اكتمل إنتاج الحلقة خلال/);
  assert.match(settledHtml, /عرض وتحميل في أرشيف أثر/);

  // 4. Verify ThoughtLine RTL math + Athar palette & zero Node-only imports in web/functions/
  const thoughtSrc = await readFile(path.join(WEB_ROOT, "src/components/ui/ThoughtLine.tsx"), "utf8");
  const thoughtCss = await readFile(path.join(WEB_ROOT, "src/components/ui/ThoughtLine.css"), "utf8");
  assert.match(thoughtSrc, /dirSign\s*=\s*getComputedStyle\(stack\)\.direction\s*===\s*["']rtl["']\s*\?\s*-1\s*:\s*1/);
  assert.equal(/violet|purple|indigo|cyan|#38bdf8|#0ea5e9|#8b5cf6|neon/i.test(thoughtCss), false);
  assert.match(thoughtCss, /#C9A86A/);
  assert.match(thoughtCss, /#E04F33/);
});

test("web_functions_zero_node_imports_and_ts_debt_guard", async () => {
  async function walkFiles(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    const out = [];
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        out.push(...(await walkFiles(full)));
      } else if (/\.(js|mjs|ts)$/.test(ent.name)) {
        out.push(full);
      }
    }
    return out;
  }

  const fnFiles = await walkFiles(path.join(WEB_ROOT, "functions"));
  const nodeImportRe = /\b(?:from\s+["'](?:node:|fs(?:\/|$)|path|child_process|crypto|os|http|https|stream|buffer)["']|require\(["'](?:node:|fs|path|child_process|crypto|os|http|https|stream|buffer)["']\))/;
  for (const file of fnFiles) {
    const content = await readFile(file, "utf8");
    assert.equal(nodeImportRe.test(content), false, `Node-only import found in ${file}`);
  }
});
