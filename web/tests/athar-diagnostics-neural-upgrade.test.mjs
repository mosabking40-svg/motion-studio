import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import {
  handleDiagnosticsRequest,
  onRequest as diagnosticsOnRequest,
} from "../functions/api/editorial/diagnostics.js";
import {
  buildNeuralPipelineGraph,
  getConnectedEdgeIds,
  getConnectedPeerIds,
} from "../src/components/neural/neuralPipelineGraph.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { build } = require(path.join(WEB_ROOT, "node_modules/esbuild"));
const React = require(path.join(WEB_ROOT, "node_modules/react"));
const { renderToStaticMarkup } = require(path.join(WEB_ROOT, "node_modules/react-dom/server"));

async function loadStudioBundle() {
  const bundled = await build({
    stdin: {
      contents: `
        export * as diag from "./src/lib/studioDiagnostics";
        export * as api from "./src/lib/editorialApi";
        export { AtharNavBar } from "./src/components/AtharNavBar";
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
  return mod.exports;
}

function installMockLocalStorage(reloadFn) {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    key(i) {
      return [...store.keys()][i] ?? null;
    },
    removeItem(k) {
      store.delete(k);
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
  };
  reloadFn();
  return () => {
    globalThis.localStorage = prev;
  };
}

async function renderTsxComponent(relEntryPath, exportName, props) {
  const entryAbs = path.join(WEB_ROOT, relEntryPath);
  const bundled = await build({
    entryPoints: [entryAbs],
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    jsx: "automatic",
    define: { "import.meta.env": "{}" },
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

test("diagnostics_endpoint_zero_node_imports_and_valid_json_all_paths", async () => {
  const src = await readFile(
    path.join(WEB_ROOT, "functions/api/editorial/diagnostics.js"),
    "utf8",
  );
  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
  const nodeBuiltinRe = /^(?:node:|fs|path|child_process|os|crypto|http|https|stream|util|zlib|net|tls)(?:\/|$)/;
  for (const match of src.matchAll(importRe)) {
    const spec = match[1] || match[2] || "";
    assert.equal(nodeBuiltinRe.test(spec), false, `Forbidden Node import ${spec}`);
  }

  // Non-GET returns 405 JSON
  const postRes = await handleDiagnosticsRequest(
    new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "POST" }),
    {},
    fetch,
  );
  assert.equal(postRes.status, 405);
  assert.match(postRes.headers.get("content-type") || "", /application\/json/i);
  const postJson = await postRes.json();
  assert.equal(postJson.ok, false);

  // Unhandled/empty env returns valid JSON flagging missing env vars explicitly
  const emptyRes = await diagnosticsOnRequest({
    request: new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
    env: null,
  });
  assert.equal(emptyRes.status, 200);
  assert.match(emptyRes.headers.get("content-type") || "", /application\/json/i);
  const emptyJson = await emptyRes.json();
  assert.equal(emptyJson.ok, false);
  const msgs = emptyJson.incidents.map((i) => i.messageAr).join("\n");
  assert.match(msgs, /SUPABASE_URL/);
  assert.match(msgs, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(msgs, /GITHUB_TOKEN/);
});

test("diagnostics_endpoint_audits_last_5_runs_failed_job_step_and_auth_401", async () => {
  const jsonRes = (data, status = 200, headers = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });

  // 1. Healthy Supabase + 5 render-video.yml runs where 2 failed with distinct jobs/steps
  const mockRuns = [
    {
      id: 905,
      run_number: 105,
      status: "completed",
      conclusion: "success",
      created_at: "2026-12-13T12:00:00Z",
      updated_at: "2026-12-13T12:05:00Z",
      html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/905",
      display_title: "Render #105",
    },
    {
      id: 904,
      run_number: 104,
      status: "completed",
      conclusion: "failure",
      created_at: "2026-12-13T11:00:00Z",
      updated_at: "2026-12-13T11:04:00Z",
      html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/904",
      display_title: "Render #104",
    },
    {
      id: 903,
      run_number: 103,
      status: "completed",
      conclusion: "success",
      created_at: "2026-12-13T10:00:00Z",
      updated_at: "2026-12-13T10:04:00Z",
      html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/903",
      display_title: "Render #103",
    },
    {
      id: 902,
      run_number: 102,
      status: "completed",
      conclusion: "failure",
      created_at: "2026-12-13T09:00:00Z",
      updated_at: "2026-12-13T09:03:00Z",
      html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/902",
      display_title: "Render #102",
    },
    {
      id: 901,
      run_number: 101,
      status: "completed",
      conclusion: "success",
      created_at: "2026-12-13T08:00:00Z",
      updated_at: "2026-12-13T08:03:00Z",
      html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/901",
      display_title: "Render #101",
    },
  ];

  let requestedPerPage = null;
  const fetchMock = async (rawUrl) => {
    const url = new URL(rawUrl);
    if (url.hostname === "mock-athar.supabase.co") {
      return jsonRes([{ id: "pitch-1" }], 200);
    }
    if (url.pathname.endsWith("/actions/workflows/render-video.yml/runs")) {
      requestedPerPage = url.searchParams.get("per_page");
      return jsonRes({ workflow_runs: mockRuns }, 200);
    }
    if (url.pathname.endsWith("/actions/runs/904/jobs")) {
      return jsonRes({
        jobs: [
          {
            name: "render-remotion-video",
            conclusion: "failure",
            steps: [
              { name: "Checkout repo", conclusion: "success" },
              { name: "Run Remotion bundle & render", conclusion: "failure" },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/actions/runs/902/jobs")) {
      return jsonRes({
        jobs: [
          {
            name: "editorial-director",
            conclusion: "failure",
            steps: [{ name: "Generate Arabic TTS audio", conclusion: "failure" }],
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch URL: ${rawUrl}`);
  };

  // Supports env aliases SUPABASE_KEY and GITHUB_PAT
  const res = await handleDiagnosticsRequest(
    new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
    {
      SUPABASE_URL: "https://mock-athar.supabase.co",
      SUPABASE_KEY: "supa-alias-key-123456",
      GITHUB_PAT: "ghp_alias_pat_123456",
      GITHUB_OWNER: "mosabking40-svg",
      GITHUB_REPO: "motion-studio",
    },
    fetchMock,
  );

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(requestedPerPage, "5");
  assert.equal(data.recent_runs.length, 5);
  assert.equal(data.supabase.status, "connected");
  assert.equal(data.github_actions.status, "connected");
  assert.equal(data.ok, true);
  assert.equal(data.latest_run.run_number, 105);
  assert.equal(data.incidents.length, 2);

  const inc904 = data.incidents.find((i) => i.id === "gh-run-failure-904");
  assert.ok(inc904);
  assert.ok(inc904.fingerprint.includes("904"));
  assert.match(inc904.fingerprint, /^github-actions:render-video\.yml:904:/);
  assert.equal(inc904.severity, "warning");
  assert.equal(inc904.historical, true);
  assert.equal(inc904.source, "GitHub Actions");
  assert.match(inc904.messageAr, /#104/);
  assert.match(inc904.messageAr, /render-remotion-video/);
  assert.match(inc904.messageAr, /Run Remotion bundle & render/);
  assert.equal(inc904.actionUrl, "https://github.com/mosabking40-svg/motion-studio/actions/runs/904");
  assert.match(inc904.technicalDetails, /failed_job:\s*render-remotion-video/);
  assert.match(inc904.technicalDetails, /failed_step:\s*Run Remotion bundle & render/);

  const inc902 = data.incidents.find((i) => i.id === "gh-run-failure-902");
  assert.ok(inc902);
  assert.equal(inc902.severity, "warning");
  assert.equal(inc902.historical, true);
  assert.match(inc902.messageAr, /editorial-director/);
  assert.match(inc902.messageAr, /Generate Arabic TTS audio/);

  // 1b. When the newest run itself FAILED, that newest failure stays critical + active (ok=false)
  const latestFailFetch = async (rawUrl, init) => {
    const url = new URL(rawUrl);
    if (url.pathname.endsWith("/actions/workflows/render-video.yml/runs")) {
      return jsonRes({
        workflow_runs: [
          {
            id: 906,
            run_number: 106,
            status: "completed",
            conclusion: "failure",
            created_at: "2026-12-13T11:00:00Z",
            updated_at: "2026-12-13T11:02:00Z",
            html_url: "https://github.com/mosabking40-svg/motion-studio/actions/runs/906",
            display_title: "Latest failed run",
          },
          ...mockRuns,
        ],
      });
    }
    if (url.pathname.endsWith("/actions/runs/906/jobs")) {
      return jsonRes({
        jobs: [
          {
            name: "render",
            conclusion: "failure",
            steps: [{ name: "Resolve target episode or slug", conclusion: "failure" }],
          },
        ],
      });
    }
    return fetchMock(rawUrl, init);
  };
  const activeFailRes = await handleDiagnosticsRequest(
    new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
    {
      SUPABASE_URL: "https://mock-athar.supabase.co",
      SUPABASE_KEY: "supa-alias-key-123456",
      GITHUB_PAT: "ghp_alias_pat_123456",
      GITHUB_OWNER: "mosabking40-svg",
      GITHUB_REPO: "motion-studio",
    },
    latestFailFetch,
  );
  assert.equal(activeFailRes.status, 200);
  const activeFailData = await activeFailRes.json();
  assert.equal(activeFailData.ok, false);
  const inc906 = activeFailData.incidents.find((i) => i.id === "gh-run-failure-906");
  assert.ok(inc906);
  assert.equal(inc906.severity, "critical");
  assert.equal(inc906.historical, false);

  // 2. Expired 401 tokens + rate limit 403 handled cleanly as JSON
  const authFailFetch = async (rawUrl) => {
    const url = new URL(rawUrl);
    if (url.hostname === "mock-athar.supabase.co") {
      return jsonRes({ message: "Invalid API key" }, 401);
    }
    return jsonRes({ message: "Bad credentials" }, 401);
  };
  const authRes = await handleDiagnosticsRequest(
    new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
    {
      SUPABASE_URL: "https://mock-athar.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "bad-key-123",
      GITHUB_TOKEN: "bad-gh-token-123",
    },
    authFailFetch,
  );
  assert.equal(authRes.status, 200);
  const authJson = await authRes.json();
  assert.equal(authJson.ok, false);
  assert.ok(authJson.incidents.some((i) => i.source === "Supabase" && i.severity === "critical"));
  assert.ok(authJson.incidents.some((i) => i.source === "GitHub Actions" && i.severity === "critical"));
});

test("studio_diagnostics_store_30_item_cap_unread_count_and_api_auto_capture", async () => {
  const { diag, api, AtharNavBar } = await loadStudioBundle();
  const {
    STUDIO_DIAGNOSTICS_STORAGE_KEY,
    clearStudioDiagnostics,
    getStudioDiagnostics,
    getUnreadErrorCount,
    markAllDiagnosticsRead,
    mergeServerDiagnostics,
    recordStudioIncident,
    reloadStudioDiagnosticsFromStorage,
  } = diag;
  const { approveEditorialPitch, fetchEditorialDashboard, requestEditorialPitchOrTopic } = api;

  const restoreLs = installMockLocalStorage(reloadStudioDiagnosticsFromStorage);
  const prevFetch = globalThis.fetch;
  try {
    clearStudioDiagnostics();
    assert.equal(getUnreadErrorCount(), 0);

    // Record 35 incidents -> capped at 30 newest
    for (let i = 1; i <= 35; i += 1) {
      recordStudioIncident({
        severity: i % 5 === 0 ? "warning" : "critical",
        source: "API",
        messageAr: `خطأ تجريبي رقم ${i}`,
        technicalDetails: `code=${i}`,
        timestamp: new Date(Date.UTC(2026, 11, 13, 12, 0, i)).toISOString(),
      });
    }

    const stored = getStudioDiagnostics();
    assert.equal(stored.length, 30);
    assert.equal(getUnreadErrorCount(), 30);
    assert.equal(stored[0].messageAr, "خطأ تجريبي رقم 35");
    assert.equal(stored[29].messageAr, "خطأ تجريبي رقم 6");

    // Verify localStorage persistence
    const rawPersisted = JSON.parse(globalThis.localStorage.getItem(STUDIO_DIAGNOSTICS_STORAGE_KEY));
    assert.equal(rawPersisted.length, 30);

    // Mark all read -> unread becomes 0 while incidents remain
    markAllDiagnosticsRead();
    assert.equal(getUnreadErrorCount(), 0);
    assert.equal(getStudioDiagnostics().length, 30);

    // Merge server incident with fingerprint deduplication
    mergeServerDiagnostics([
      {
        id: "srv-1",
        fingerprint: "gh-run-failure:999:job:step",
        severity: "critical",
        source: "GitHub Actions",
        messageAr: "فشل تشغيل #999",
        technicalDetails: "run_id: 999",
        timestamp: "2026-12-13T13:00:00.000Z",
        actionUrl: "https://github.com/org/repo/actions/runs/999",
      },
    ]);
    assert.equal(getUnreadErrorCount(), 1);
    markAllDiagnosticsRead();
    assert.equal(getUnreadErrorCount(), 0);

    // Re-merging same fingerprint keeps read=true
    mergeServerDiagnostics([
      {
        id: "srv-1-dup",
        fingerprint: "gh-run-failure:999:job:step",
        severity: "critical",
        source: "GitHub Actions",
        messageAr: "فشل تشغيل #999",
        technicalDetails: "run_id: 999",
        timestamp: "2026-12-13T13:05:00.000Z",
      },
    ]);
    assert.equal(getUnreadErrorCount(), 0);

    // Clear all
    clearStudioDiagnostics();
    assert.equal(getStudioDiagnostics().length, 0);
    assert.equal(getUnreadErrorCount(), 0);

    // Verify automatic capture from editorialApi.ts failures
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.includes("/dashboard")) {
        return new Response(JSON.stringify({ ok: false, error: "Dashboard API error (HTTP 500)" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ ok: false, error: "GitHub workflow dispatch failed (HTTP 502)" }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    };

    await assert.rejects(() =>
      approveEditorialPitch({
        pitch_id: "11111111-1111-4111-8111-111111111111",
        flags: {
          ENABLE_SCRIPT_CRITIC: true,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: true,
          APPROVAL_MODE: "manual",
        },
      }),
    );
    await assert.rejects(() =>
      requestEditorialPitchOrTopic({
        action: "hunt",
        blueprint: "athar_tiktok_ar",
        flags: {
          ENABLE_SCRIPT_CRITIC: true,
          ENABLE_CODE_GUARD: true,
          ENABLE_VISUAL_CRITIC: true,
          APPROVAL_MODE: "manual",
        },
      }),
    );
    await assert.rejects(() => fetchEditorialDashboard());

    const captured = getStudioDiagnostics();
    assert.equal(captured.length, 3);
    assert.equal(getUnreadErrorCount(), 3);
    assert.equal(captured[0].source, "API");
    assert.equal(captured[1].source, "GitHub Actions");
    assert.match(captured[1].technicalDetails, /http_status:\s*502/);

    // Verify AtharNavBar pulsing unread dot when unreadErrorCount > 0 (rendered in same bundle!)
    // AND verify @.athar953 handle and Track B button are completely removed from AtharNavBar
    const navHtml = renderToStaticMarkup(
      React.createElement(AtharNavBar, {
        activeTab: "decision",
        onSelectTab: () => {},
      }),
    );
    assert.match(navHtml, /data-unread-errors="3"/);
    assert.match(navHtml, /athar-led-pulse/);
    assert.match(navHtml, /#E04F33/);
    assert.equal(navHtml.includes("@.athar953"), false, "AtharNavBar must not render @.athar953 handle");
    assert.equal(/Track B/i.test(navHtml), false, "AtharNavBar must not render Track B button");
  } finally {
    globalThis.fetch = prevFetch;
    clearStudioDiagnostics();
    restoreLs();
  }
});

test("neural_pipeline_graph_80_to_110_beziers_3_pins_tiered_and_hover_illumination", async () => {
  const standbyGraph = buildNeuralPipelineGraph({
    telemetry: null,
    pendingPitch: null,
    latestCriticReport: null,
    recentEpisodes: [],
    pipelineFlags: {
      ENABLE_SCRIPT_CRITIC: true,
      ENABLE_CODE_GUARD: true,
      ENABLE_VISUAL_CRITIC: true,
      APPROVAL_MODE: "manual",
    },
    activeRuns: [],
    nowMs: Date.parse("2026-12-13T12:00:00.000Z"),
  });

  // 1. 80-110 genuine Cubic Bezier edges
  assert.ok(
    standbyGraph.edges.length >= 80 && standbyGraph.edges.length <= 110,
    `Expected 80-110 Cubic Bezier edges, got ${standbyGraph.edges.length}`,
  );
  for (const edge of standbyGraph.edges) {
    assert.match(edge.d, /^M\s+[-\d.]+\s+[-\d.]+\s+C\s+[-\d.]+/);
  }

  // 2. Ambient 60fps gold pulses exist even in STANDBY / IDLE mode
  assert.equal(standbyGraph.metrics.runId, "STANDBY");
  assert.ok(standbyGraph.edges.some((e) => e.pulse === "ambient"));

  // 3. Every one of the 5 input + 8 tiered execution nodes has 3 telemetry rows and 3 port pins
  assert.equal(standbyGraph.sourceNodes.length, 5);
  assert.equal(standbyGraph.executionNodes.length, 8);
  for (const node of standbyGraph.allNodes) {
    assert.equal(node.telemetryRows.length, 3, `${node.id} must have 3 telemetry rows`);
    assert.equal(node.portsIn.length, 3, `${node.id} must have 3 portsIn`);
    assert.equal(node.portsOut.length, 3, `${node.id} must have 3 portsOut`);
  }
  // Verify tiered execution architecture (tiers 1, 2, 3)
  const tiers = new Set(standbyGraph.executionNodes.map((n) => n.tier));
  assert.deepEqual([...tiers].sort(), [1, 2, 3]);

  // 4. Hover Illumination resolves connected edges & peer nodes accurately
  const directorEdges = getConnectedEdgeIds(standbyGraph.edges, "exec_director_router");
  assert.ok(directorEdges.size >= 8);
  const directorPeers = getConnectedPeerIds(standbyGraph.edges, "exec_director_router");
  assert.ok(directorPeers.has("exec_asset_guard"));
  assert.ok(directorPeers.has("exec_script_critic"));
  assert.ok(directorPeers.has("exec_visual_critic"));

  // 5. Hybrid HTML+SVG render: zero SVG <text> in node cards, dark scrollbars in theme CSS
  const canvasHtml = await renderTsxComponent(
    "src/components/neural/LiveNeuralPipelineCanvas.tsx",
    "LiveNeuralPipelineCanvas",
    {
      telemetry: null,
      pendingPitch: null,
      latestCriticReport: null,
      recentEpisodes: [],
      pipelineFlags: {
        ENABLE_SCRIPT_CRITIC: true,
        ENABLE_CODE_GUARD: true,
        ENABLE_VISUAL_CRITIC: true,
        APPROVAL_MODE: "manual",
      },
      activeRuns: [],
      loading: false,
      error: null,
      onRefresh: async () => {},
      onSelectEpisode: () => {},
      onTriggerHunt: async () => {},
    },
  );
  assert.match(canvasHtml, /data-hybrid-canvas="html-svg"/);
  assert.match(canvasHtml, /athar-bezier-pulse-ambient/);
  assert.match(canvasHtml, /data-port-pin="src_topic_seed-out-0"/);
  assert.match(canvasHtml, /data-port-pin="exec_director_router-in-2"/);
  assert.equal(/<svg[\s\S]*?<text[\s\S]*?<\/svg>/.test(canvasHtml), false);

  // 5b. Performance guarantees: memoized static mesh, <= 16 ambient pulses, zero SVG <filter> blur, no NEURAL TOPOLOGY badge
  const ambientPulseMatches = canvasHtml.match(/class="athar-bezier-pulse-ambient"/g) || [];
  assert.ok(
    ambientPulseMatches.length >= 1 && ambientPulseMatches.length <= 16,
    `Expected 1..16 ambient pulses in STANDBY, got ${ambientPulseMatches.length}`,
  );
  assert.equal(/<filter\b|feGaussianBlur/i.test(canvasHtml), false, "LiveNeuralPipelineCanvas must not use SVG blur filters on wire paths");
  assert.equal(canvasHtml.includes("NEURAL TOPOLOGY"), false, "NEURAL TOPOLOGY fluff badge must be removed");
  const canvasSrc = await readFile(
    path.join(WEB_ROOT, "src/components/neural/LiveNeuralPipelineCanvas.tsx"),
    "utf8",
  );
  assert.match(canvasSrc, /React\.memo/);
  assert.match(canvasSrc, /StaticBezierMeshLayer/);

  // 6. Dark custom scrollbar + EngineRoomPage Live Diagnostics section + zero forbidden colors
  const themeCss = await readFile(path.join(WEB_ROOT, "src/styles/athar-theme.css"), "utf8");
  assert.match(themeCss, /scrollbar-color:\s*#2A2F38\s+#16191E/i);
  assert.match(themeCss, /::-webkit-scrollbar-track/);
  assert.match(themeCss, /::-webkit-scrollbar-thumb:hover/);

  const engineHtml = await renderTsxComponent("src/pages/EngineRoomPage.tsx", "EngineRoomPage", {
    flags: {
      ENABLE_SCRIPT_CRITIC: true,
      ENABLE_CODE_GUARD: true,
      ENABLE_VISUAL_CRITIC: true,
      APPROVAL_MODE: "manual",
    },
    savingFlags: false,
    flagsNotice: null,
    flagsError: null,
    onUpdateFlags: async () => {},
    githubSettings: { owner: "mosabking40-svg", repo: "motion-studio", branch: "main", pat: "" },
    studioSettings: { channel_handle: "@.athar953" },
    onSaveGitHub: () => {},
    onSaveStudio: () => {},
    onSignOut: () => {},
  });
  assert.match(engineHtml, /سجل أعطال وملاحظات الاستوديو \(Live Diagnostics\)/);
  assert.match(engineHtml, /إعادة الفحص/);
  assert.match(engineHtml, /مسح السجل/);
  assert.match(engineHtml, /مسارات الإنتاج الإضافية/);
  assert.match(engineHtml, /Track B • الإنجليزية 16:9/);
  assert.match(engineHtml, /بوابة الموافقة التحريرية/);
  // Verify the 3 Critic Council hardware toggles were removed cleanly from EngineRoomPage
  assert.equal(/ENABLE_SCRIPT_CRITIC|ENABLE_CODE_GUARD|ENABLE_VISUAL_CRITIC/.test(engineHtml), false);
  assert.equal(/لوحة مفاتيح مجلس النقّاد/.test(engineHtml), false);
});

test("diagnostics_dismissal_persistence_and_no_resurrection_of_old_runs", async () => {
  const { diag } = await loadStudioBundle();
  const {
    STUDIO_DISMISSED_FINGERPRINTS_STORAGE_KEY,
    clearStudioDiagnostics,
    dismissStudioIncident,
    getDismissedIncidentFingerprints,
    getStudioDiagnostics,
    getUnreadErrorCount,
    mergeServerDiagnostics,
    reloadStudioDiagnosticsFromStorage,
    restoreDismissedDiagnostics,
  } = diag;

  const restoreLs = installMockLocalStorage(reloadStudioDiagnosticsFromStorage);
  try {
    restoreDismissedDiagnostics();
    clearStudioDiagnostics();

    // Historical warnings (#89, #88, #86) never light red unread LED dot
    const oldRuns = [
      {
        id: "gh-run-failure-89",
        fingerprint: "gh-run-failure:89:generate-script:Generate script",
        severity: "warning",
        historical: true,
        source: "GitHub Actions",
        messageAr: "تنبيه تاريخي #89",
        technicalDetails: "run_id: 89",
        timestamp: "2026-12-13T10:00:00.000Z",
      },
      {
        id: "gh-run-failure-88",
        fingerprint: "gh-run-failure:88:render:Resolve target episode or slug",
        severity: "warning",
        historical: true,
        source: "GitHub Actions",
        messageAr: "تنبيه تاريخي #88",
        technicalDetails: "run_id: 88",
        timestamp: "2026-12-13T09:00:00.000Z",
      },
      {
        id: "gh-run-failure-86",
        fingerprint: "gh-run-failure:86:generate-script:Generate script",
        severity: "critical",
        historical: false,
        source: "GitHub Actions",
        messageAr: "فشل #86",
        technicalDetails: "run_id: 86",
        timestamp: "2026-12-13T08:00:00.000Z",
      },
    ];

    mergeServerDiagnostics(oldRuns);
    assert.equal(getStudioDiagnostics().length, 3);
    // Only non-historical #86 increments unreadErrorCount
    assert.equal(getUnreadErrorCount(), 1);

    // Dismiss #86 individually and clear remaining historical items (#89, #88)
    dismissStudioIncident("gh-run-failure:86:generate-script:Generate script");
    assert.equal(getStudioDiagnostics().length, 2);
    clearStudioDiagnostics();
    assert.equal(getStudioDiagnostics().length, 0);
    assert.ok(getDismissedIncidentFingerprints().length >= 3);

    // Simulate reload + re-scan: historical #89/#88/#86 MUST NOT resurrect
    reloadStudioDiagnosticsFromStorage();
    const persistedKeys = JSON.parse(
      globalThis.localStorage.getItem(STUDIO_DISMISSED_FINGERPRINTS_STORAGE_KEY),
    );
    assert.ok(Array.isArray(persistedKeys) && persistedKeys.length >= 3);

    mergeServerDiagnostics(oldRuns);
    assert.equal(getStudioDiagnostics().length, 0);
    assert.equal(getUnreadErrorCount(), 0);

    // Brand-new run (#90) with a fresh run_id/fingerprint DOES appear immediately
    mergeServerDiagnostics([
      ...oldRuns,
      {
        id: "gh-run-failure-90",
        fingerprint: "gh-run-failure:90:render:Verify output deliverables",
        severity: "critical",
        historical: false,
        source: "GitHub Actions",
        messageAr: "فشل تشغيل #90",
        technicalDetails: "run_id: 90",
        timestamp: "2026-12-13T12:00:00.000Z",
      },
    ]);
    assert.equal(getStudioDiagnostics().length, 1);
    assert.equal(getStudioDiagnostics()[0].id, "gh-run-failure-90");
    assert.equal(getUnreadErrorCount(), 1);
  } finally {
    restoreLs();
  }
});

test("dismissing_run_89_does_not_hide_run_94_at_identical_job_and_step", async () => {
  const { handleDiagnosticsRequest } = await import("../functions/api/editorial/diagnostics.js");
  const { diag } = await loadStudioBundle();
  const {
    clearStudioDiagnostics,
    getStudioDiagnostics,
    getUnreadErrorCount,
    mergeServerDiagnostics,
    reloadStudioDiagnosticsFromStorage,
    restoreDismissedDiagnostics,
  } = diag;

  const jsonRes = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const makeFetchForRun = (runId, runNumber) => async (rawUrl) => {
    const url = new URL(rawUrl);
    if (url.hostname === "mock-athar.supabase.co") {
      return jsonRes([{ id: "pitch-1" }], 200);
    }
    if (url.pathname.endsWith("/actions/workflows/render-video.yml/runs")) {
      return jsonRes({
        workflow_runs: [
          {
            id: runId,
            run_number: runNumber,
            status: "completed",
            conclusion: "failure",
            created_at: `2026-12-13T1${runNumber === 94 ? "5" : "0"}:00:00Z`,
            updated_at: `2026-12-13T1${runNumber === 94 ? "5" : "0"}:02:00Z`,
            html_url: `https://github.com/mosabking40-svg/motion-studio/actions/runs/${runId}`,
            display_title: `Run #${runNumber}`,
          },
        ],
      });
    }
    if (url.pathname.endsWith(`/actions/runs/${runId}/jobs`)) {
      return jsonRes({
        jobs: [
          {
            name: "generate-script",
            conclusion: "failure",
            steps: [
              {
                name: "Generate script via Gemini ListModels & sync to Supabase",
                conclusion: "failure",
              },
            ],
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch URL: ${rawUrl}`);
  };

  const env = {
    SUPABASE_URL: "https://mock-athar.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "supa-key-123",
    GITHUB_TOKEN: "ghp_test_123",
    GITHUB_OWNER: "mosabking40-svg",
    GITHUB_REPO: "motion-studio",
  };

  const restoreLs = installMockLocalStorage(reloadStudioDiagnosticsFromStorage);
  try {
    restoreDismissedDiagnostics();
    clearStudioDiagnostics();

    // 1. Scan & dismiss Run #89 failing at "Generate script via Gemini ListModels & sync to Supabase"
    const res89 = await handleDiagnosticsRequest(
      new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
      env,
      makeFetchForRun(890001, 89),
    );
    const data89 = await res89.json();
    assert.equal(data89.incidents.length, 1);
    assert.ok(data89.incidents[0].fingerprint.includes("890001"));

    mergeServerDiagnostics(data89.incidents);
    assert.equal(getStudioDiagnostics().length, 1);
    clearStudioDiagnostics(data89.incidents.map((i) => i.fingerprint || i.id));
    assert.equal(getStudioDiagnostics().length, 0);

    // 2. New Run #94 fails at the EXACT SAME job & step -> must remain visible & active!
    const res94 = await handleDiagnosticsRequest(
      new Request("https://example.pages.dev/api/editorial/diagnostics", { method: "GET" }),
      env,
      makeFetchForRun(940001, 94),
    );
    const data94 = await res94.json();
    assert.equal(data94.incidents.length, 1);
    assert.ok(data94.incidents[0].fingerprint.includes("940001"));
    assert.notEqual(data94.incidents[0].fingerprint, data89.incidents[0].fingerprint);

    mergeServerDiagnostics(data94.incidents);
    const active = getStudioDiagnostics();
    assert.equal(active.length, 1);
    assert.equal(active[0].id, "gh-run-failure-940001");
    assert.equal(getUnreadErrorCount(), 1);
  } finally {
    restoreLs();
  }
});
