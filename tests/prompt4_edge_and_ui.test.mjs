import assert from "node:assert/strict";
import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

let hooksRegistered = false;
function ensureTsHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
        const basePath = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
        for (const c of [basePath, `${basePath}.ts`, `${basePath}.tsx`, `${basePath}.js`]) {
          if (fs.existsSync(c) && fs.statSync(c).isFile()) {
            return { shortCircuit: true, url: pathToFileURL(c).href };
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
        const src = fs.readFileSync(fileURLToPath(url), "utf8");
        const out = ts.transpileModule(src, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
        });
        return { shortCircuit: true, format: "module", source: out.outputText };
      }
      return nextLoad(url, context);
    },
  });
}

test("Prompt 4 Edge compliance: ZERO Node-only imports inside web/functions/", () => {
  const fnRoot = path.join(REPO_ROOT, "web", "functions");
  const nodeImportRe = /(?:from\s+["'](?:node:)?(?:fs|path|child_process|crypto)(?:\/[^"']*)?["']|require\(["'](?:node:)?(?:fs|path|child_process|crypto)["']\))/;

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|ts|mjs)$/.test(entry.name)) {
        const txt = fs.readFileSync(full, "utf8");
        assert.equal(nodeImportRe.test(txt), false, `Forbidden Node-only import found in ${full}`);
      }
    }
  };
  walk(fnRoot);
});

test("Prompt 4 download-asset.js: Range 206 streaming, private-repo auth stripping & SSRF guards", async () => {
  const { handleDownloadAssetRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/download-asset.js")).href
  );

  // 1) Block SSRF / localhost / path traversal
  for (const badUrl of [
    "http://localhost:8080/secret.mp4",
    "https://127.0.0.1/secret.mp4",
    "https://evil.example.com/payload.mp4",
    "https://github.com/mosabking40-svg/motion-studio/releases/download/ep-1/../../etc/passwd",
  ]) {
    const r = await handleDownloadAssetRequest(
      new Request(`https://athar.pages.dev/api/download-asset?url=${encodeURIComponent(badUrl)}`),
      {},
    );
    assert.equal(r.status, 403, `Expected 403 for ${badUrl}, got ${r.status}`);
  }

  // 2) Private repo tag+asset -> resolves API asset URL, follows 302 to Azure blob, strips Authorization, forwards Range -> 206!
  const fetchCalls = [];
  const fakeFetch = async (url, init = {}) => {
    const authHeader = init.headers instanceof Headers ? init.headers.get("Authorization") : init.headers?.Authorization;
    const rangeHeader = init.headers instanceof Headers ? init.headers.get("Range") : init.headers?.Range;
    fetchCalls.push({ url, authHeader, rangeHeader });

    if (String(url).includes("/releases/tags/episode-abc")) {
      return new Response(
        JSON.stringify({ assets: [{ id: 555, name: "master.mp4", content_type: "video/mp4", size: 1000 }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (String(url).includes("/releases/assets/555")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://objects.githubusercontent.com/signed/master.mp4?sig=xyz" },
      });
    }
    if (String(url).includes("objects.githubusercontent.com")) {
      return new Response(new Uint8Array([0, 1, 2, 3]), {
        status: 206,
        headers: {
          "Content-Range": "bytes 0-3/1000",
          "Content-Length": "4",
          "Accept-Ranges": "bytes",
        },
      });
    }
    return new Response("Not Found", { status: 404 });
  };

  const rangeRes = await handleDownloadAssetRequest(
    new Request("https://athar.pages.dev/api/download-asset?tag=episode-abc&asset=master.mp4&inline=1", {
      headers: { Range: "bytes=0-3" },
    }),
    { GITHUB_TOKEN: "ghp_secret_tok", GITHUB_OWNER: "mosabking40-svg", GITHUB_REPO: "motion-studio" },
    fakeFetch,
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("Content-Range"), "bytes 0-3/1000");
  assert.equal(rangeRes.headers.get("Accept-Ranges"), "bytes");
  assert.ok(rangeRes.headers.get("Content-Disposition")?.startsWith("inline;"));

  // Token sent ONLY to api.github.com, STRIPPED on redirect to objects.githubusercontent.com!
  const apiCall = fetchCalls.find((c) => c.url.includes("/releases/assets/555"));
  const blobCall = fetchCalls.find((c) => c.url.includes("objects.githubusercontent.com"));
  assert.equal(apiCall.authHeader, "Bearer ghp_secret_tok");
  assert.equal(blobCall.authHeader, null);
  assert.equal(blobCall.rangeHeader, "bytes=0-3");
});

test("Prompt 4 factory-gate.js: approve_render & kill_and_regenerate anti-cliche memory loop", async () => {
  const { handleFactoryGateRequest, resolveStageMode } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/factory-gate.js")).href
  );

  assert.equal(resolveStageMode("draft", "athar_youtube_ar"), "draft_youtube_master");
  assert.equal(resolveStageMode("render", "athar_youtube_ar"), "render_youtube_master");
  assert.equal(resolveStageMode("draft", "athar_tiktok_ar"), "draft_tiktok_viral");
  assert.equal(resolveStageMode("render", "athar_tiktok_ar"), "render_tiktok_viral");

  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
    if (String(url).includes("/rest/v1/episodes?select=")) {
      return new Response(
        JSON.stringify([{ id: "11111111-1111-1111-1111-111111111111", platform: "youtube", title: "حلقة التوليب", script_json: { blueprint_id: "athar_youtube_ar" } }]),
        { status: 200 },
      );
    }
    if (String(url).includes("/rest/v1/episodes") && init.method === "POST") {
      return new Response(JSON.stringify([{ id: "22222222-2222-2222-2222-222222222222" }]), { status: 201 });
    }
    if (String(url).includes("/rest/v1/editorial_blacklist")) {
      return new Response("", { status: 201 });
    }
    if (String(url).includes("/actions/workflows/render-video.yml/dispatches")) {
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", GITHUB_TOKEN: "ghp_tok" };

  // Approve render reuses exact episode_id
  const appRes = await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({ action: "approve_render", episode_id: "11111111-1111-1111-1111-111111111111", title_override: "عنوان معدل" }),
    }),
    env,
    fakeFetch,
  );
  const appJson = await appRes.json();
  assert.equal(appRes.status, 200);
  assert.equal(appJson.mode, "render_youtube_master");
  assert.equal(appJson.episode_id, "11111111-1111-1111-1111-111111111111");

  // Kill records angle to editorial_blacklist and dispatches fresh draft_youtube_master
  const killRes = await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({
        action: "kill_and_regenerate",
        episode_id: "11111111-1111-1111-1111-111111111111",
        rejected_angle: "زاوية مكررة عن الصمت",
      }),
    }),
    env,
    fakeFetch,
  );
  const killJson = await killRes.json();
  assert.equal(killRes.status, 200);
  assert.equal(killJson.mode, "draft_youtube_master");
  assert.equal(killJson.memory_recorded, true);
  assert.ok(calls.some((c) => c.url.includes("editorial_blacklist") && c.body?.term === "زاوية مكررة عن الصمت"));
});

test("Prompt 4 archiveHelpers: resolveEpisodeBundle, QA badge & awaiting_approval detection", async () => {
  ensureTsHooks();
  const { isAwaitingApprovalDraft, resolveEpisodeBundle, resolveEpisodeQaScore, buildEdgeAssetProxyUrl } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/src/lib/archiveHelpers.ts")).href
  );

  assert.equal(
    isAwaitingApprovalDraft({ status: "script_ready", script_json: { workflow_stage: "awaiting_approval" } }),
    true,
  );
  assert.equal(isAwaitingApprovalDraft({ status: "completed", script_json: { workflow_stage: "awaiting_approval" } }), false);

  const ep = {
    id: "ep-1",
    slug: "tulip-2k",
    platform: "youtube",
    title: "فقاعة التوليب",
    qa_score: 8.7,
    qa_verdict: { art_director_verdict: "ممتاز" },
    bundle_assets: {
      release_tag: "episode-ep-1",
      main_video: { name: "tulip-2k.mp4", size_bytes: 150 * 1024 * 1024, download_url: "https://github.com/o/r/releases/download/episode-ep-1/tulip-2k.mp4" },
      covers: {
        A: { url: "https://github.com/o/r/releases/download/episode-ep-1/cover_a.png", asset_name: "cover_a.png" },
        B: { url: "https://github.com/o/r/releases/download/episode-ep-1/cover_b.png", asset_name: "cover_b.png" },
        C: { url: "https://github.com/o/r/releases/download/episode-ep-1/cover_c.png", asset_name: "cover_c.png" },
      },
      spinoffs: [
        { spinoff_id: "spinoff-1", title: "مقطع 1", duration_sec: 32, asset_name: "s1.mp4", size_mb: 18.4, download_url: "https://github.com/o/r/releases/download/episode-ep-1/s1.mp4" },
        { spinoff_id: "spinoff-2", title: "مقطع 2", duration_sec: 29, asset_name: "s2.mp4", size_mb: 16.2, download_url: "https://github.com/o/r/releases/download/episode-ep-1/s2.mp4" },
        { spinoff_id: "spinoff-3", title: "مقطع 3", duration_sec: 41, asset_name: "s3.mp4", size_mb: 24.1, download_url: "https://github.com/o/r/releases/download/episode-ep-1/s3.mp4" },
      ],
    },
  };

  const bundle = resolveEpisodeBundle(ep);
  assert.equal(bundle.mainSizeLabel, "150.0 MB");
  assert.equal(bundle.covers.length, 3);
  assert.equal(bundle.spinoffs.length, 3);
  assert.ok(bundle.mainPlayUrl?.startsWith("/api/download-asset?"));
  assert.deepEqual(resolveEpisodeQaScore(ep), { score: 8.7, verdict: "ممتاز" });
  assert.ok(buildEdgeAssetProxyUrl({ tag: "episode-1", asset: "a.mp4", inline: true })?.includes("inline=1"));
});

test("Hotfix #4: pitches/request, factory-gate & workflow default YouTube to draft_youtube_master (stage=draft)", async () => {
  const { handlePitchRequestEndpoint } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/editorial/pitches/request.js")).href
  );
  const { handleFactoryGateRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/factory-gate.js")).href
  );

  const dispatchedModes = [];
  const fakeFetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u.includes("/actions/workflows/render-video.yml/dispatches")) {
      dispatchedModes.push(body?.inputs?.mode);
      return new Response(null, { status: 204 });
    }
    if (u.includes("/rest/v1/episodes") && init.method === "POST") {
      return new Response(
        JSON.stringify([{ id: "33333333-3333-3333-3333-333333333333", slug: "athar-yt-test", platform: "youtube" }]),
        { status: 201 },
      );
    }
    if (u.includes("/rest/v1/rpc/next_episode_number")) {
      return new Response(JSON.stringify(12), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const env = {
    SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "svc",
    GITHUB_TOKEN: "ghp_tok",
  };

  // 1) Legacy pitches/request defaults YouTube -> draft_youtube_master (stage=draft)
  const reqYt = await handlePitchRequestEndpoint(
    new Request("https://athar.pages.dev/api/editorial/pitches/request", {
      method: "POST",
      body: JSON.stringify({
        action: "manual_topic",
        blueprint: "athar_youtube_ar",
        topic: "فقاعة التوليب عام 1637",
      }),
    }),
    env,
    fakeFetch,
  );
  const reqYtJson = await reqYt.json();
  assert.equal(reqYt.status, 200);
  assert.equal(reqYtJson.stage, "draft");
  assert.equal(reqYtJson.mode, "draft_youtube_master");

  // 2) factory-gate dispatch_draft defaults TikTok -> draft_tiktok_viral (stage=draft)
  const fgTt = await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({
        action: "dispatch_draft",
        blueprint: "athar_tiktok_ar",
        topic: "انحياز التأطير عام 1981",
      }),
    }),
    env,
    fakeFetch,
  );
  const fgTtJson = await fgTt.json();
  assert.equal(fgTt.status, 200);
  assert.equal(fgTtJson.stage, "draft");
  assert.equal(fgTtJson.mode, "draft_tiktok_viral");

  assert.deepEqual(dispatchedModes, ["draft_youtube_master", "draft_tiktok_viral"]);

  // 3) Workflow YAML defaults mode to draft_youtube_master
  const wfText = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/render-video.yml"), "utf8");
  assert.match(wfText, /default:\s*["']?draft_youtube_master["']?/);

  // 4) App.tsx routes DecisionRoomPage submit handlers through dispatchFactoryDraft
  const appText = fs.readFileSync(path.join(REPO_ROOT, "web/src/App.tsx"), "utf8");
  assert.match(appText, /dispatchFactoryDraft\(/);
  assert.doesNotMatch(appText, /requestEditorialPitchOrTopic\(/);
});

function readHeaderValue(headers, name) {
  if (!headers) return "";
  if (headers instanceof Headers) return (headers.get(name) || "").trim();
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return String(v || "").trim();
  }
  return "";
}

test("GitHub API compliance: every GitHub fetch() in web/functions/api/ sends a non-empty User-Agent header", async () => {
  const apiRoot = path.join(REPO_ROOT, "web", "functions", "api");
  const extraFiles = [path.join(REPO_ROOT, "web", "_shared", "editorial-helpers.js")];
  const filesToScan = [...extraFiles];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|ts|mjs)$/.test(entry.name)) filesToScan.push(full);
    }
  };
  walk(apiRoot);

  // Helper: check whether a source file assigns a non-empty User-Agent inside an object literal or Headers.set()
  const collectUserAgentSymbols = (sf) => {
    const symbols = new Set();
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const initText = node.initializer.getText(sf);
        if (/["']?User-Agent["']?\s*:\s*["'][^"']+["']/i.test(initText)) {
          symbols.add(node.name.text);
        }
        if (/\.set\(\s*["']User-Agent["']\s*,\s*["'][^"']+["']/i.test(initText)) {
          symbols.add(node.name.text);
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        if (
          node.expression.name.text === "set" &&
          ts.isIdentifier(node.expression.expression) &&
          node.arguments.length >= 2 &&
          /["']User-Agent["']/i.test(node.arguments[0].getText(sf)) &&
          /["'][^"']+["']/.test(node.arguments[1].getText(sf))
        ) {
          symbols.add(node.expression.expression.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return symbols;
  };

  let verifiedCalls = 0;
  for (const file of filesToScan) {
    const text = fs.readFileSync(file, "utf8");
    if (!text.includes("api.github.com")) continue;

    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const uaSymbols = collectUserAgentSymbols(sf);

    const checkCall = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const fnName = node.expression.text;
        if ((fnName === "fetch" || fnName === "fetchImpl") && node.arguments.length >= 1) {
          const urlArg = node.arguments[0].getText(sf);
          const initArg = node.arguments[1];
          const relFile = path.relative(REPO_ROOT, file);

          // Identify calls targeting GitHub REST API (directly or via known GitHub URL variables)
          const isGhCall =
            /api\.github\.com|baseRepoUrl|endpoint|varUrl|createUrl|runsUrl|jobsUrl|jobsEndpoint|ghHeaders/i.test(urlArg) ||
            (initArg && /Accept["']?\s*:\s*["']application\/vnd\.github|GITHUB_API_HEADERS|ghHeaders/i.test(initArg.getText(sf)));

          // Skip Supabase REST calls that happen to live in the same file
          if (isGhCall && !/supabase|supa\.url/i.test(urlArg)) {
            verifiedCalls += 1;
            if (fnName === "fetchImpl" && relFile.endsWith("download-asset.js") && urlArg === "currentUrl") {
              assert.ok(
                /baseHeaders\.set\(\s*["']User-Agent["']\s*,\s*["'][^"']+["']\s*\)/i.test(text),
                `${relFile}: download-asset.js must set a non-empty User-Agent on baseHeaders`,
              );
              return;
            }
            if (fnName === "fetchImpl" && relFile.endsWith("download.js") && urlArg === "currentUrl") {
              assert.ok(
                /reqHeaders\.set\(\s*["']User-Agent["']\s*,\s*["'][^"']+["']\s*\)/i.test(text),
                `${relFile}: download.js must set a non-empty User-Agent on reqHeaders for GitHub hosts`,
              );
              return;
            }
            assert.ok(initArg && ts.isObjectLiteralExpression(initArg), `${relFile}: GitHub fetch() at line ${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} is missing init options`);
            const headersProp = initArg.properties.find(
              (p) =>
                (ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/["']/g, "") === "headers") ||
                (ts.isShorthandPropertyAssignment(p) && p.name.text === "headers"),
            );
            assert.ok(headersProp, `${relFile}: GitHub fetch() at line ${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} is missing headers`);
            const headerExpr = ts.isShorthandPropertyAssignment(headersProp) ? headersProp.name : headersProp.initializer;
            const hText = headerExpr.getText(sf);
            const hasInlineUa = /["']?User-Agent["']?\s*:\s*["'][^"']+["']/i.test(hText);
            const hasSymbolUa =
              (ts.isIdentifier(headerExpr) && uaSymbols.has(headerExpr.text)) ||
              (ts.isCallExpression(headerExpr) &&
                ts.isIdentifier(headerExpr.expression) &&
                uaSymbols.has(headerExpr.expression.text));
            assert.ok(
              hasInlineUa || hasSymbolUa,
              `${relFile}: GitHub fetch() at line ${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} is missing a non-empty User-Agent header`,
            );
          }
        }
      }
      ts.forEachChild(node, checkCall);
    };
    checkCall(sf);
  }
  assert.ok(verifiedCalls >= 10, `Expected at least 10 GitHub fetch() call sites, verified ${verifiedCalls}`);

  // Runtime verification: factory-gate.js & download-asset.js & download.js actually emit User-Agent on the wire
  const { handleFactoryGateRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/factory-gate.js")).href
  );
  const { handleDownloadAssetRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/download-asset.js")).href
  );
  const { handleDownloadRequest } = await import(
    pathToFileURL(path.join(REPO_ROOT, "web/functions/api/download.js")).href
  );

  const wireCalls = [];
  const spyFetch = async (url, init = {}) => {
    const u = String(url);
    wireCalls.push({
      url: u,
      userAgent: readHeaderValue(init.headers, "User-Agent"),
      accept: readHeaderValue(init.headers, "Accept"),
      apiVersion: readHeaderValue(init.headers, "X-GitHub-Api-Version"),
    });
    if (u.includes("/rest/v1/episodes")) {
      return new Response(JSON.stringify([{ id: "44444444-4444-4444-4444-444444444444" }]), { status: 201 });
    }
    if (u.includes("/actions/workflows/render-video.yml/dispatches")) {
      return new Response(null, { status: 204 });
    }
    if (u.includes("/releases/tags/ep-ua")) {
      return new Response(JSON.stringify({ assets: [{ id: 77, name: "clip.mp4", content_type: "video/mp4" }] }), { status: 200 });
    }
    if (u.includes("/releases/assets/77") || u.includes("/releases/download/ep-ua/clip.mp4")) {
      return new Response(new Uint8Array([1, 2]), { status: 200, headers: { "Content-Length": "2" } });
    }
    return new Response("ok", { status: 200 });
  };

  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", GITHUB_TOKEN: "ghp_tok" };
  await handleFactoryGateRequest(
    new Request("https://athar.pages.dev/api/factory-gate", {
      method: "POST",
      body: JSON.stringify({ action: "dispatch_draft", blueprint: "athar_youtube_ar", topic: "اختبار User-Agent" }),
    }),
    env,
    spyFetch,
  );
  await handleDownloadAssetRequest(
    new Request("https://athar.pages.dev/api/download-asset?tag=ep-ua&asset=clip.mp4"),
    env,
    spyFetch,
  );
  await handleDownloadRequest(
    new Request("https://athar.pages.dev/api/download?url=" + encodeURIComponent("https://github.com/mosabking40-svg/motion-studio/releases/download/ep-ua/clip.mp4")),
    env,
    spyFetch,
  );

  const ghWireCalls = wireCalls.filter((c) => c.url.includes("api.github.com") || c.url.includes("github.com/"));
  assert.ok(ghWireCalls.length >= 4, `Expected >= 4 GitHub wire calls, got ${ghWireCalls.length}`);
  for (const call of ghWireCalls) {
    assert.ok(call.userAgent.length > 0, `Missing User-Agent for ${call.url}`);
    assert.equal(call.apiVersion, "2022-11-28", `Missing/invalid X-GitHub-Api-Version for ${call.url}`);
    if (call.url.includes("/releases/assets/") || call.url.includes("/releases/download/")) {
      assert.equal(call.accept, "application/octet-stream", `Expected octet-stream Accept for ${call.url}`);
    } else {
      assert.equal(call.accept, "application/vnd.github+json", `Expected vnd.github+json Accept for ${call.url}`);
    }
  }
});
