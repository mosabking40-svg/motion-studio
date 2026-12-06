import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  constantTimeEqual,
  maskSecretValue,
  scrubSecretText,
  sha256Hex,
} from "../_shared/track-b-auth.js";
import { handleVaultRequest } from "../functions/api/track-b/vault.js";
import { handleActionsRequest } from "../functions/api/track-b/actions.js";
import { handleChannelsRequest } from "../functions/api/track-b/channels.ts";
import { GEMINI_MODEL_WATERFALL, handleProposeRequest } from "../functions/api/track-b/propose.ts";
import { handleDownloadRequest } from "../functions/api/download.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const TEST_ENV_BASE = {
  SUPABASE_URL: "https://mock-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-key-99999999",
  TRACK_B_ADMIN_PIN: "correct-horse-battery-staple-2026",
  GITHUB_TOKEN: "ghp_MockGitHubWorkflowDispatchToken123456",
  GITHUB_OWNER: "mosabking40-svg",
  GITHUB_REPO: "motion-studio",
};

function createMockBackend({
  githubDispatchHandler,
  geminiHandler,
  vaultErrorOnUpsert = null,
} = {}) {
  const lockouts = new Map();
  const vaultRows = [];
  const episodes = [];
  const channels = [];
  const proposals = [];
  const githubCalls = [];
  const geminiCalls = [];
  let seqId = 1;

  const makeUuid = () => {
    const hex = String(seqId++).padStart(12, "0");
    return `11111111-2222-4333-8444-${hex}`;
  };

  const jsonRes = (data, status = 200) =>
    new Response(data === null ? "" : JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchImpl = async (rawUrl, init = {}) => {
    const url = new URL(rawUrl);
    const method = (init.method || "GET").toUpperCase();
    const bodyText = typeof init.body === "string" ? init.body : "";
    const parsedBody = bodyText ? JSON.parse(bodyText) : null;

    if (url.hostname === "api.github.com") {
      githubCalls.push({
        url: rawUrl,
        method,
        headers: init.headers || {},
        body: parsedBody,
      });
      if (githubDispatchHandler) {
        return githubDispatchHandler(rawUrl, init, parsedBody);
      }
      return new Response(null, { status: 204 });
    }

    if (url.hostname === "generativelanguage.googleapis.com") {
      geminiCalls.push({
        url: rawUrl,
        method,
        headers: init.headers || {},
        body: parsedBody,
      });
      if (geminiHandler) {
        return geminiHandler(rawUrl, init, parsedBody);
      }
      return jsonRes(
        {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      topic: "How the Sunk Cost Trap Hijacks Rational Choices",
                      episode_slug: "sunk-cost-trap-choices",
                      hook_preview:
                        "Most people finish terrible movies just because they bought the ticket. Here's why loss aversion flips rational math.",
                      outline_chapters: [
                        {
                          chapter_index: 1,
                          title: "The Theater Experiment",
                          beat_summary: "Two identical audiences react to sunk ticket price.",
                          key_visual: "SplitComparison",
                        },
                      ],
                      critic_summary: {
                        hook_retention_critic: "Immediate everyday paradox lands in 4s.",
                        pacing_clarity_critic: "Clean progressive causal arc.",
                        ctr_packaging_critic: "Curiosity gap with tangible mechanism.",
                        overall_score: 92,
                      },
                    }),
                  },
                ],
              },
            },
          ],
        },
        200,
      );
    }

    if (url.hostname === "mock-project.supabase.co" && url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);

      if (table === "track_b_admin_lockout") {
        if (method === "GET") {
          const eqParam = url.searchParams.get("client_hash") || "";
          const clientHash = eqParam.startsWith("eq.") ? eqParam.slice(3) : "";
          const row = lockouts.get(clientHash);
          return jsonRes(row ? [structuredClone(row)] : [], 200);
        }
        if (method === "POST") {
          const existing = lockouts.get(parsedBody.client_hash) || {};
          const merged = { ...existing, ...parsedBody };
          lockouts.set(parsedBody.client_hash, merged);
          return new Response(null, { status: 201 });
        }
      }

      if (table === "track_b_vault") {
        if (method === "GET") {
          let rows = [...vaultRows];
          if (url.searchParams.get("is_active") === "eq.true") {
            rows = rows.filter((r) => r.is_active === true);
          }
          const idParam = url.searchParams.get("id") || "";
          if (idParam.startsWith("eq.")) {
            const targetId = idParam.slice(3);
            rows = rows.filter((r) => r.id === targetId);
          }
          rows.sort((a, b) => a.priority - b.priority || a.key_name.localeCompare(b.key_name));
          return jsonRes(rows.map((r) => structuredClone(r)), 200);
        }

        if (method === "POST") {
          if (vaultErrorOnUpsert) {
            return jsonRes({ message: vaultErrorOnUpsert }, 500);
          }
          const idx = vaultRows.findIndex((r) => r.key_name === parsedBody.key_name);
          const nowIso = new Date().toISOString();
          let saved;
          if (idx >= 0) {
            saved = { ...vaultRows[idx], ...parsedBody, updated_at: nowIso };
            vaultRows[idx] = saved;
          } else {
            saved = {
              id: makeUuid(),
              created_at: nowIso,
              updated_at: nowIso,
              ...parsedBody,
            };
            vaultRows.push(saved);
          }
          return jsonRes([structuredClone(saved)], 201);
        }

        if (method === "PATCH") {
          const idParam = url.searchParams.get("id") || "";
          const targetId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
          const idx = vaultRows.findIndex((r) => r.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          vaultRows[idx] = { ...vaultRows[idx], ...parsedBody };
          return jsonRes([structuredClone(vaultRows[idx])], 200);
        }

        if (method === "DELETE") {
          const idParam = url.searchParams.get("id") || "";
          const targetId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
          const idx = vaultRows.findIndex((r) => r.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          const [removed] = vaultRows.splice(idx, 1);
          return jsonRes([structuredClone(removed)], 200);
        }
      }

      if (table === "track_b_episodes") {
        if (method === "GET") {
          const limit = Number(url.searchParams.get("limit") || "30");
          const ordered = [...episodes]
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .slice(0, limit);
          return jsonRes(ordered.map((r) => structuredClone(r)), 200);
        }

        if (method === "POST") {
          const idx = episodes.findIndex((e) => e.slug === parsedBody.slug);
          const nowIso = new Date().toISOString();
          let saved;
          if (idx >= 0) {
            saved = { ...episodes[idx], ...parsedBody, updated_at: nowIso };
            episodes[idx] = saved;
          } else {
            saved = {
              id: makeUuid(),
              created_at: nowIso,
              updated_at: nowIso,
              ...parsedBody,
            };
            episodes.push(saved);
          }
          return jsonRes([structuredClone(saved)], 201);
        }

        if (method === "PATCH") {
          const idParam = url.searchParams.get("id") || "";
          const targetId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
          const idx = episodes.findIndex((e) => e.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          episodes[idx] = { ...episodes[idx], ...parsedBody };
          return jsonRes([structuredClone(episodes[idx])], 200);
        }
      }

      if (table === "track_b_channel_profiles") {
        if (method === "GET") {
          let rows = [...channels];
          const activeParam = url.searchParams.get("is_active") || "";
          if (activeParam === "eq.true") {
            rows = rows.filter((r) => r.is_active === true);
          }
          const idParam = url.searchParams.get("id") || "";
          if (idParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.id === idParam.slice(3));
          }
          const slugParam = url.searchParams.get("slug") || "";
          if (slugParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.slug === slugParam.slice(3));
          }
          return jsonRes(rows.map((r) => structuredClone(r)), 200);
        }

        if (method === "POST") {
          const existing = channels.find((c) => c.slug === parsedBody.slug);
          if (existing) {
            return jsonRes({ message: "duplicate key value violates unique constraint" }, 409);
          }
          const nowIso = new Date().toISOString();
          const saved = {
            id: makeUuid(),
            created_at: nowIso,
            updated_at: nowIso,
            ...parsedBody,
          };
          channels.push(saved);
          return jsonRes([structuredClone(saved)], 201);
        }

        if (method === "PATCH") {
          const idParam = url.searchParams.get("id") || "";
          const slugParam = url.searchParams.get("slug") || "";
          const idx = channels.findIndex((c) =>
            idParam.startsWith("eq.")
              ? c.id === idParam.slice(3)
              : slugParam.startsWith("eq.")
                ? c.slug === slugParam.slice(3)
                : false,
          );
          if (idx < 0) return jsonRes([], 200);
          channels[idx] = { ...channels[idx], ...parsedBody };
          return jsonRes([structuredClone(channels[idx])], 200);
        }
      }

      if (table === "track_b_proposals") {
        if (method === "GET") {
          let rows = [...proposals];
          const chParam = url.searchParams.get("channel_id") || "";
          if (chParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.channel_id === chParam.slice(3));
          }
          const idParam = url.searchParams.get("id") || "";
          if (idParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.id === idParam.slice(3));
          }
          return jsonRes(rows.map((r) => structuredClone(r)), 200);
        }

        if (method === "POST") {
          const saved = {
            id: makeUuid(),
            created_at: new Date().toISOString(),
            ...parsedBody,
          };
          proposals.push(saved);
          return jsonRes([structuredClone(saved)], 201);
        }

        if (method === "PATCH") {
          const idParam = url.searchParams.get("id") || "";
          const targetId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
          const idx = proposals.findIndex((p) => p.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          proposals[idx] = { ...proposals[idx], ...parsedBody };
          return jsonRes([structuredClone(proposals[idx])], 200);
        }
      }
    }

    throw new Error(`Unexpected fetch URL in offline test: ${method} ${rawUrl}`);
  };

  return {
    fetchImpl,
    lockouts,
    vaultRows,
    episodes,
    channels,
    proposals,
    githubCalls,
    geminiCalls,
  };
}

function extractWorkflowDispatchInputKeys(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const keys = [];
  let inInputs = false;
  for (const line of lines) {
    if (/^\s{4}inputs:\s*$/.test(line)) {
      inInputs = true;
      continue;
    }
    if (inInputs) {
      if (/^(permissions|jobs|env):/.test(line)) break;
      const m = line.match(/^\s{6}([a-z0-9_]+):\s*$/);
      if (m) keys.push(m[1]);
    }
  }
  return keys;
}

test("sql_migration_invariants", async () => {
  const sql = await readFile(
    path.join(REPO_ROOT, "supabase/migrations/006_track_b_compiler.sql"),
    "utf8",
  );
  const vaultReaderPy = await readFile(path.join(REPO_ROOT, "track_b/vault_reader.py"), "utf8");
  const pipelineCliPy = await readFile(path.join(REPO_ROOT, "track_b/pipeline_cli.py"), "utf8");

  // 1. ZERO ALTER TABLE or DROP targeting Track-A tables
  const trackATables = ["episodes", "episode_analytics", "channel_playbook", "studio_settings"];
  for (const tbl of trackATables) {
    const alterRe = new RegExp(`\\bALTER\\s+TABLE\\s+(?:public\\.)?${tbl}\\b`, "i");
    const dropTableRe = new RegExp(`\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?${tbl}\\b`, "i");
    const dropPolicyRe = new RegExp(`\\bON\\s+(?:public\\.)?${tbl}\\b`, "i");
    assert.equal(alterRe.test(sql), false, `Must not ALTER Track-A table ${tbl}`);
    assert.equal(dropTableRe.test(sql), false, `Must not DROP Track-A table ${tbl}`);
    assert.equal(dropPolicyRe.test(sql), false, `Must not alter policies/triggers on Track-A table ${tbl}`);
  }

  // 2. RLS enabled on all 3 Track-B tables
  assert.match(sql, /alter\s+table\s+public\.track_b_episodes\s+enable\s+row\s+level\s+security/i);
  assert.match(sql, /alter\s+table\s+public\.track_b_vault\s+enable\s+row\s+level\s+security/i);
  assert.match(sql, /alter\s+table\s+public\.track_b_admin_lockout\s+enable\s+row\s+level\s+security/i);

  // 3. REVOKE ALL on vault & lockout + ZERO anon/authenticated policies on vault & lockout
  assert.match(sql, /revoke\s+all\s+on\s+public\.track_b_vault\s+from\s+anon,\s*authenticated/i);
  assert.match(sql, /revoke\s+all\s+on\s+public\.track_b_admin_lockout\s+from\s+anon,\s*authenticated/i);
  assert.equal(/create\s+policy[^;]*?\bon\s+public\.track_b_vault\b/i.test(sql), false);
  assert.equal(/create\s+policy[^;]*?\bon\s+public\.track_b_admin_lockout\b/i.test(sql), false);

  // 4. Anon write-lock + read-only SELECT policy on track_b_episodes (zero write policies)
  assert.match(
    sql,
    /revoke\s+all\s+on\s+public\.track_b_episodes\s+from\s+public,\s*anon,\s*authenticated\s*;/i,
  );
  assert.match(
    sql,
    /revoke\s+insert,\s*update,\s*delete,\s*truncate\s+on\s+public\.track_b_episodes\s+from\s+public,\s*anon,\s*authenticated\s*;/i,
  );
  assert.match(
    sql,
    /grant\s+select\s+on\s+public\.track_b_episodes\s+to\s+anon,\s*authenticated\s*;/i,
  );
  assert.match(
    sql,
    /create\s+policy\s+"Public read track_b_episodes"\s+on\s+public\.track_b_episodes\s+for\s+select\s+to\s+anon,\s*authenticated\s+using\s*\(\s*true\s*\)/i,
  );
  assert.equal(
    /create\s+policy[^;]*?\bon\s+public\.track_b_episodes\b[^;]*?\bfor\s+(insert|update|delete|all)\b/i.test(
      sql,
    ),
    false,
  );

  // 5. Column parity with track_b/vault_reader.py
  const vaultSelectMatch = vaultReaderPy.match(/\?select=([a-z0-9_,]+)/);
  assert.ok(vaultSelectMatch, "vault_reader.py must contain track_b_vault ?select= clause");
  const vaultQueriedCols = vaultSelectMatch[1].split(",");
  const vaultTableBlock = sql.match(/create\s+table\s+if\s+not\s+exists\s+public\.track_b_vault\s*\(([\s\S]*?)\);/i);
  assert.ok(vaultTableBlock, "track_b_vault CREATE TABLE block must exist");
  for (const col of vaultQueriedCols) {
    assert.match(
      vaultTableBlock[1],
      new RegExp(`\\b${col}\\b`),
      `track_b_vault missing column queried by vault_reader.py: ${col}`,
    );
  }

  // 6. Column parity with track_b/pipeline_cli.py + required Track-B columns
  assert.match(pipelineCliPy, /"total_frames"/);
  assert.match(pipelineCliPy, /"chapter_count"/);
  assert.match(pipelineCliPy, /"release_url"/);
  assert.match(pipelineCliPy, /"storage_cleaned_at"/);
  const episodesBlock = sql.match(
    /create\s+table\s+if\s+not\s+exists\s+public\.track_b_episodes\s*\(([\s\S]*?)\);/i,
  );
  assert.ok(episodesBlock, "track_b_episodes CREATE TABLE block must exist");

  const requiredEpisodeCols = [
    "id",
    "slug",
    "topic",
    "target_duration_sec",
    "voice_engine",
    "whisper_model",
    "dry_run_only",
    "status",
    "stage",
    "total_frames",
    "chapter_count",
    "video_url",
    "release_url",
    "release_tag",
    "storage_cleaned_at",
    "packaging_kit",
    "chapters_txt",
    "master_manifest",
    "preview_url",
    "storyboard_url",
    "thumb_url",
    "ab_compare_urls",
    "error_log",
    "created_at",
    "updated_at",
  ];
  for (const col of requiredEpisodeCols) {
    assert.match(
      episodesBlock[1],
      new RegExp(`\\b${col}\\b`),
      `track_b_episodes missing column: ${col}`,
    );
  }
  assert.ok(episodesBlock[1].includes("^[a-z0-9]+(?:-[a-z0-9]+)*$"));
});

test("auth_passphrase_length_and_db_lockout", async () => {
  // Constant-time helper & masking sanity checks
  assert.equal(await constantTimeEqual("alpha-beta-123456", "alpha-beta-123456"), true);
  assert.equal(await constantTimeEqual("alpha-beta-123456", "alpha-beta-123457"), false);
  assert.equal(await constantTimeEqual("short", "much-longer-secret"), false);
  assert.equal(maskSecretValue("gsk_abcdef1234"), "gsk_••••1234");
  assert.equal(maskSecretValue("shortkey"), "••••");

  const backend = createMockBackend();

  // Weak (<16 chars) or missing TRACK_B_ADMIN_PIN must fail closed with 503
  for (const badPin of [undefined, "", "too-short-15chr", "                "]) {
    const req = new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": badPin || "anything-at-all-1234",
      },
      body: JSON.stringify({ action: "verify_auth" }),
    });
    const res = await handleActionsRequest(
      req,
      { ...TEST_ENV_BASE, TRACK_B_ADMIN_PIN: badPin },
      backend.fetchImpl,
    );
    assert.equal(res.status, 503);
  }

  // 5 consecutive failed attempts from one IP -> persisted to DB -> 6th attempt returns 429 even with valid passphrase
  const attackerIp = "203.0.113.42";
  const attackerHash = await sha256Hex(`${attackerIp}:track_b_admin`);
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const req = new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": attackerIp,
        "X-Track-B-Passphrase": `wrong-passphrase-attempt-${attempt}`,
      },
      body: JSON.stringify({ action: "verify_auth" }),
    });
    const res = await handleActionsRequest(req, TEST_ENV_BASE, backend.fetchImpl);
    assert.equal(res.status, 401);
    const data = await res.json();
    assert.equal(data.attemptsRemaining, 5 - attempt);
  }

  const lockedRow = backend.lockouts.get(attackerHash);
  assert.ok(lockedRow, "Lockout row must be persisted in Supabase table");
  assert.equal(lockedRow.failed_attempts, 5);
  assert.ok(Date.parse(lockedRow.locked_until) > Date.now());

  // Attempt #6 with the CORRECT passphrase must still be blocked with 429
  const blockedReq = new Request("https://example.pages.dev/api/track-b/actions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": attackerIp,
      "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
    },
    body: JSON.stringify({ action: "verify_auth" }),
  });
  const blockedRes = await handleActionsRequest(blockedReq, TEST_ENV_BASE, backend.fetchImpl);
  assert.equal(blockedRes.status, 429);
  const blockedData = await blockedRes.json();
  assert.ok(blockedData.retryAfterSec > 0);
  assert.ok(Number(blockedRes.headers.get("Retry-After")) > 0);

  // Separate IP: 2 bad attempts then 1 valid attempt resets failed_attempts to 0
  const adminIp = "198.51.100.77";
  const adminHash = await sha256Hex(`${adminIp}:track_b_admin`);
  for (let i = 0; i < 2; i += 1) {
    await handleActionsRequest(
      new Request("https://example.pages.dev/api/track-b/actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": adminIp,
          "X-Track-B-Passphrase": "wrong-passphrase-on-typo",
        },
        body: JSON.stringify({ action: "verify_auth" }),
      }),
      TEST_ENV_BASE,
      backend.fetchImpl,
    );
  }
  assert.equal(backend.lockouts.get(adminHash).failed_attempts, 2);

  const okRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": adminIp,
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ action: "verify_auth" }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(okRes.status, 200);
  assert.equal(backend.lockouts.get(adminHash).failed_attempts, 0);
  assert.equal(backend.lockouts.get(adminHash).locked_until, null);
});

test("vault_never_leaks_raw_secrets", async () => {
  const backend = createMockBackend();
  const rawGeminiSecret = "AIzaSyFakeGeminiSecretValue998877665544";
  const rawGroqSecret = "gsk_FakeGroqBackupSecretValue11223344";

  // GET must be rejected with 405
  const getRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", { method: "GET" }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(getRes.status, 405);

  // Validation checks
  const badProviderRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "upsert",
        provider: "openai",
        key_name: "bad_provider",
        secret_value: rawGeminiSecret,
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(badProviderRes.status, 400);

  // Upsert Gemini + Groq keys
  for (const [provider, keyName, secretVal, priority] of [
    ["gemini", "gemini_backup_1", rawGeminiSecret, 15],
    ["groq", "groq_backup_1", rawGroqSecret, 30],
  ]) {
    const upRes = await handleVaultRequest(
      new Request("https://example.pages.dev/api/track-b/vault", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
        },
        body: JSON.stringify({
          action: "upsert",
          provider,
          key_name: keyName,
          secret_value: secretVal,
          priority,
        }),
      }),
      TEST_ENV_BASE,
      backend.fetchImpl,
    );
    assert.equal(upRes.status, 200);
    const upText = await upRes.text();
    assert.equal(upText.includes(rawGeminiSecret), false);
    assert.equal(upText.includes(rawGroqSecret), false);
    assert.equal(upText.includes('"secret_value"'), false);
    const upJson = JSON.parse(upText);
    assert.equal(upJson.ok, true);
    assert.equal("secret_value" in upJson.key, false);
    assert.equal(upJson.key.masked_preview, maskSecretValue(secretVal));
  }

  // List keys -> masked_preview ONLY, zero raw secret_value anywhere in serialized payload
  const listRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ action: "list" }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(listRes.status, 200);
  const listText = await listRes.text();
  assert.equal(listText.includes(rawGeminiSecret), false);
  assert.equal(listText.includes(rawGroqSecret), false);
  assert.equal(listText.includes('"secret_value"'), false);

  const listJson = JSON.parse(listText);
  assert.equal(listJson.keys.length, 2);
  assert.equal(listJson.keys[0].masked_preview, "AIza••••5544");
  assert.equal(listJson.keys[1].masked_preview, "gsk_••••3344");

  // Toggle + Delete work cleanly and never leak secret_value
  const toggleRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ action: "toggle", id: listJson.keys[0].id }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(toggleRes.status, 200);
  const toggleText = await toggleRes.text();
  assert.equal(toggleText.includes(rawGeminiSecret), false);
  assert.equal(JSON.parse(toggleText).key.is_active, false);

  const delRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ action: "delete", id: listJson.keys[1].id }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(delRes.status, 200);
  assert.equal(backend.vaultRows.length, 1);

  // Error scrubbing check: upstream error echoing secret_value & service key must be redacted
  const leakyBackend = createMockBackend({
    vaultErrorOnUpsert: `rejected key ${rawGeminiSecret} with apikey ${TEST_ENV_BASE.SUPABASE_SERVICE_ROLE_KEY}`,
  });
  const errRes = await handleVaultRequest(
    new Request("https://example.pages.dev/api/track-b/vault", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "upsert",
        provider: "gemini",
        key_name: "gemini_err_test",
        secret_value: rawGeminiSecret,
      }),
    }),
    TEST_ENV_BASE,
    leakyBackend.fetchImpl,
  );
  assert.equal(errRes.status, 502);
  const errText = await errRes.text();
  assert.equal(errText.includes(rawGeminiSecret), false);
  assert.equal(errText.includes(TEST_ENV_BASE.SUPABASE_SERVICE_ROLE_KEY), false);
  assert.match(errText, /\[REDACTED\]/);
});

test("actions_produce_cleanup_and_slug_shield", async () => {
  const renderWorkflowYaml = await readFile(
    path.join(REPO_ROOT, ".github/workflows/track-b-render.yml"),
    "utf8",
  );
  const cleanupWorkflowYaml = await readFile(
    path.join(REPO_ROOT, ".github/workflows/track-b-cleanup.yml"),
    "utf8",
  );
  const expectedRenderInputs = extractWorkflowDispatchInputKeys(renderWorkflowYaml).sort();
  const expectedCleanupInputs = extractWorkflowDispatchInputKeys(cleanupWorkflowYaml).sort();

  const backend = createMockBackend();
  backend.vaultRows.push({
    id: "99999999-9999-4999-8999-999999999999",
    provider: "gemini",
    key_name: "gemini_active",
    secret_value: "AIzaSyMockActiveKey1234567890",
    priority: 10,
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  // 1. Unauthenticated POST must return 401
  const unauthRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "produce",
        topic: "How Rome built concrete harbors",
        episode_slug: "roman-concrete-harbors",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(unauthRes.status, 401);
  assert.equal(backend.githubCalls.length, 0);

  // 2. Injection / invalid slugs must return 400 without DB writes or GitHub dispatch
  const badSlugs = [
    "../etc/passwd",
    "bad slug",
    "Upper-Case",
    "a",
    "slug;rm -rf /",
    "slug\necho",
    "slug--double",
    "-leading-dash",
  ];
  for (const badSlug of badSlugs) {
    for (const action of ["produce", "cleanup"]) {
      const badRes = await handleActionsRequest(
        new Request("https://example.pages.dev/api/track-b/actions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
          },
          body: JSON.stringify({
            action,
            topic: "Valid documentary topic here",
            episode_slug: badSlug,
          }),
        }),
        TEST_ENV_BASE,
        backend.fetchImpl,
      );
      assert.equal(badRes.status, 400, `Slug ${JSON.stringify(badSlug)} must be rejected for ${action}`);
    }
  }
  assert.equal(backend.episodes.length, 0);
  assert.equal(backend.githubCalls.length, 0);

  // 3. Valid produce inserts DB row + dispatches track-b-render.yml with exact workflow input parity
  const prodRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "produce",
        topic: "Why the Bronze Age Collapsed in 50 Years",
        episode_slug: "bronze-age-collapse",
        target_duration_sec: 120,
        voice_engine: "ab_compare",
        whisper_model: "small.en",
        dry_run_only: true,
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(prodRes.status, 200);
  const prodData = await prodRes.json();
  assert.equal(prodData.ok, true);
  assert.equal(prodData.dispatch_status, "dispatched");
  assert.equal(prodData.episode.status, "queued");
  assert.equal(prodData.episode.slug, "bronze-age-collapse");
  assert.equal(backend.episodes.length, 1);
  assert.equal(backend.githubCalls.length, 1);

  const renderCall = backend.githubCalls[0];
  assert.equal(
    renderCall.url,
    "https://api.github.com/repos/mosabking40-svg/motion-studio/actions/workflows/track-b-render.yml/dispatches",
  );
  assert.equal(renderCall.body.ref, "main");
  assert.deepEqual(Object.keys(renderCall.body.inputs).sort(), expectedRenderInputs);
  assert.equal(typeof renderCall.body.inputs.target_duration_sec, "string");
  assert.equal(renderCall.body.inputs.target_duration_sec, "120");
  assert.equal(renderCall.body.inputs.dry_run_only, "true");
  assert.equal(renderCall.body.inputs.episode_id, prodData.episode.id);

  // 4. GET returns episodes + vault_configured + admin_pin_ready with zero secrets
  const listRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", { method: "GET" }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(listRes.status, 200);
  const listText = await listRes.text();
  assert.equal(listText.includes("AIzaSyMockActiveKey1234567890"), false);
  assert.equal(listText.includes(TEST_ENV_BASE.TRACK_B_ADMIN_PIN), false);
  assert.equal(listText.includes(TEST_ENV_BASE.GITHUB_TOKEN), false);
  const listData = JSON.parse(listText);
  assert.equal(listData.ok, true);
  assert.equal(listData.vault_configured, true);
  assert.equal(listData.admin_pin_ready, true);
  assert.equal(listData.episodes.length, 1);
  assert.equal(listData.episodes[0].slug, "bronze-age-collapse");

  // 5. Valid cleanup dispatches track-b-cleanup.yml with exact input parity
  const cleanRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "cleanup",
        episode_slug: "bronze-age-collapse",
        episode_id: prodData.episode.id,
        delete_stage_caches: true,
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(cleanRes.status, 200);
  const cleanData = await cleanRes.json();
  assert.equal(cleanData.ok, true);
  assert.equal(cleanData.dispatched, "track-b-cleanup.yml");
  assert.equal(backend.githubCalls.length, 2);

  const cleanupCall = backend.githubCalls[1];
  assert.equal(
    cleanupCall.url,
    "https://api.github.com/repos/mosabking40-svg/motion-studio/actions/workflows/track-b-cleanup.yml/dispatches",
  );
  assert.equal(cleanupCall.body.ref, "main");
  assert.deepEqual(Object.keys(cleanupCall.body.inputs).sort(), expectedCleanupInputs);
  assert.equal(cleanupCall.body.inputs.delete_stage_caches, "true");

  // 6. GitHub dispatch failure patches episode status="failed" with scrubbed error_log
  const failingBackend = createMockBackend({
    githubDispatchHandler: async () =>
      new Response(
        JSON.stringify({
          message: `Bad token Bearer ${TEST_ENV_BASE.GITHUB_TOKEN}`,
        }),
        { status: 500 },
      ),
  });
  const failProdRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "produce",
        topic: "How Roman Aqueducts Kept Cities Alive",
        episode_slug: "roman-aqueducts",
      }),
    }),
    TEST_ENV_BASE,
    failingBackend.fetchImpl,
  );
  assert.equal(failProdRes.status, 502);
  const failText = await failProdRes.text();
  assert.equal(failText.includes(TEST_ENV_BASE.GITHUB_TOKEN), false);
  const failData = JSON.parse(failText);
  assert.equal(failData.ok, false);
  assert.equal(failData.dispatch_status, "dispatch_failed");
  assert.equal(failData.episode.status, "failed");
  assert.match(failData.episode.error_log, /\[REDACTED\]/);
  assert.equal(scrubSecretText("Bearer xyz", ["xyz"]), "Bearer [REDACTED]");
});

async function collectFilesRecursive(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFilesRecursive(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function extractModuleSpecifiers(source) {
  const specs = [];
  const patterns = [
    /(?:^|\n)\s*(?:import|export)\b[^;\n]*?\bfrom\s*["']([^"']+)["']/g,
    /(?:^|\n)\s*import\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    for (const match of source.matchAll(re)) {
      specs.push(match[1]);
    }
  }
  return specs;
}

test("workers_bundle_hygiene_zero_node_imports", async () => {
  const functionsDir = path.join(REPO_ROOT, "web/functions");
  const sharedDir = path.join(REPO_ROOT, "web/_shared");
  const trackBFunctionsDir = path.join(functionsDir, "api/track-b");

  const functionFiles = await collectFilesRecursive(functionsDir);
  const sharedFiles = await collectFilesRecursive(sharedDir);

  // (a) ZERO test files inside web/functions/
  const testFilesInFunctions = functionFiles.filter((f) => /\.test\./i.test(path.basename(f)));
  assert.deepEqual(testFilesInFunctions, [], "No test files may reside inside web/functions/");

  // (b) _auth.js removed from web/functions/ and moved to web/_shared/track-b-auth.js
  const trackBEntries = (await readdir(trackBFunctionsDir)).sort();
  assert.deepEqual(trackBEntries, ["actions.js", "channels.ts", "propose.ts", "vault.js"]);
  assert.ok(
    sharedFiles.some((f) => path.basename(f) === "track-b-auth.js"),
    "web/_shared/track-b-auth.js must exist",
  );

  // (c) ZERO node:* or Node-only module imports in web/functions/ or web/_shared/
  const NODE_ONLY_MODULES = new Set([
    "fs",
    "path",
    "crypto",
    "buffer",
    "os",
    "child_process",
    "http",
    "https",
    "url",
    "stream",
    "net",
    "tls",
    "zlib",
    "util",
    "events",
    "assert",
    "test",
    "worker_threads",
    "vm",
  ]);

  const codeFiles = [...functionFiles, ...sharedFiles].filter((f) =>
    /\.(?:js|mjs|ts)$/i.test(f),
  );
  assert.ok(codeFiles.length >= 4);

  for (const filePath of codeFiles) {
    const source = await readFile(filePath, "utf8");
    const specs = extractModuleSpecifiers(source);
    for (const spec of specs) {
      assert.equal(
        spec.startsWith("node:"),
        false,
        `Forbidden node:* import ${spec} in ${filePath}`,
      );
      const rootPkg = spec.split("/")[0];
      assert.equal(
        NODE_ONLY_MODULES.has(spec) || NODE_ONLY_MODULES.has(rootPkg),
        false,
        `Forbidden Node built-in import ${spec} in ${filePath}`,
      );
    }
  }

  // Verify shared auth import paths & zero-buffering contract in download.js
  const vaultSource = await readFile(path.join(trackBFunctionsDir, "vault.js"), "utf8");
  const actionsSource = await readFile(path.join(trackBFunctionsDir, "actions.js"), "utf8");
  const downloadSource = await readFile(path.join(functionsDir, "api/download.js"), "utf8");

  assert.match(vaultSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(actionsSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.equal(/\.(?:arrayBuffer|blob|text)\s*\(/.test(downloadSource), false);
});

test("download_streaming_extensions_and_ssrf_shield", async () => {
  const makeChunkStream = (chunks) =>
    new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const chunk of chunks) {
          controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
        }
        controller.close();
      },
    });

  const makeNonBufferingResponse = ({
    status = 200,
    headers = {},
    chunks = ["stream-ok"],
  } = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    body: makeChunkStream(chunks),
    arrayBuffer() {
      throw new Error("download.js MUST NOT call .arrayBuffer()");
    },
    blob() {
      throw new Error("download.js MUST NOT call .blob()");
    },
    text() {
      throw new Error("download.js MUST NOT call .text()");
    },
  });

  // 1. Track-B allowed extensions via GitHub Release 302 -> objects.githubusercontent.com + zero buffering
  const trackBCases = [
    {
      ext: "mp4",
      file: "bronze-age.mp4",
      expectedType: "video/mp4",
      redirectTo: "https://objects.githubusercontent.com/github-production-release-asset/bronze.mp4",
    },
    {
      ext: "wav",
      file: "kokoro_sample.wav",
      expectedType: "audio/wav",
      redirectTo: "https://release-assets.githubusercontent.com/kokoro_sample.wav",
    },
    {
      ext: "html",
      file: "storyboard_preview.html",
      expectedType: "text/html; charset=utf-8",
      redirectTo: "https://myrelease.blob.core.windows.net/assets/storyboard_preview.html",
    },
    {
      ext: "png",
      file: "thumb_0.png",
      expectedType: "image/png",
      redirectTo: "https://objects.githubusercontent.com/github-production-release-asset/thumb_0.png",
    },
    {
      ext: "json",
      file: "master_manifest.json",
      expectedType: "application/json",
      redirectTo: "https://objects.githubusercontent.com/github-production-release-asset/manifest.json",
    },
  ];

  for (const tc of trackBCases) {
    const seenCalls = [];
    const upstreamUrl = `https://github.com/mosabking40-svg/motion-studio/releases/download/track-b-demo/${tc.file}`;
    const fetchMock = async (url, init = {}) => {
      seenCalls.push({ url, init });
      if (url === upstreamUrl) {
        return {
          ok: false,
          status: 302,
          headers: new Headers({ Location: tc.redirectTo }),
          body: null,
          arrayBuffer() {
            throw new Error("Must not buffer redirect");
          },
          blob() {
            throw new Error("Must not buffer redirect");
          },
          text() {
            throw new Error("Must not buffer redirect");
          },
        };
      }
      if (url === tc.redirectTo) {
        return makeNonBufferingResponse({
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": "13",
            "Accept-Ranges": "bytes",
          },
          chunks: ["chunk-1|", tc.ext],
        });
      }
      throw new Error(`Unexpected fetch target: ${url}`);
    };

    const proxyReqUrl = new URL("https://example.pages.dev/api/download");
    proxyReqUrl.searchParams.set("url", upstreamUrl);
    proxyReqUrl.searchParams.set("name", `demo-${tc.file}`);
    proxyReqUrl.searchParams.set("ext", tc.ext);

    const res = await handleDownloadRequest(
      new Request(proxyReqUrl.toString(), { method: "GET" }),
      {},
      fetchMock,
    );
    assert.equal(res.status, 200, `Expected 200 for .${tc.ext}`);
    assert.equal(seenCalls.length, 2);
    assert.equal(seenCalls[0].init.redirect, "manual");
    assert.equal(seenCalls[1].init.redirect, "manual");
    assert.equal(res.headers.get("Content-Type"), tc.expectedType);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    const disp = res.headers.get("Content-Disposition") || "";
    assert.ok(disp.startsWith("attachment;"), `Expected attachment disposition, got: ${disp}`);
    assert.ok(disp.includes("filename="));
    assert.ok(disp.includes("filename*=UTF-8''"));
    assert.equal(await res.text(), `chunk-1|${tc.ext}`);
  }

  // 2. Range forwarding & 206 Partial Content preservation across redirect hops
  const rangeCalls = [];
  const rangeRes = await handleDownloadRequest(
    new Request(
      "https://example.pages.dev/api/download?url=" +
        encodeURIComponent(
          "https://github.com/mosabking40-svg/motion-studio/releases/download/track-b-demo/full.mp4",
        ) +
        "&name=full-video&ext=mp4",
      { method: "GET", headers: { Range: "bytes=0-1023" } },
    ),
    {},
    async (url, init = {}) => {
      rangeCalls.push({ url, range: new Headers(init.headers).get("range") });
      if (url.startsWith("https://github.com/")) {
        return {
          ok: false,
          status: 302,
          headers: new Headers({
            Location: "https://objects.githubusercontent.com/assets/full.mp4",
          }),
          body: null,
        };
      }
      return makeNonBufferingResponse({
        status: 206,
        headers: {
          "Content-Length": "1024",
          "Content-Range": "bytes 0-1023/262144000",
          "Accept-Ranges": "bytes",
        },
        chunks: ["partial-bytes"],
      });
    },
  );
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeCalls[1].range, "bytes=0-1023");
  assert.equal(rangeRes.headers.get("Content-Range"), "bytes 0-1023/262144000");
  assert.equal(rangeRes.headers.get("Accept-Ranges"), "bytes");
  assert.equal(rangeRes.headers.get("Content-Length"), "1024");
  assert.equal(await rangeRes.text(), "partial-bytes");

  // 3. Track-A Supabase Storage download preserves UTF-8 Arabic filename & video/mp4 / image/png
  const trackAVideoUrl =
    "https://vssfuwvagfmhozoyqmxw.supabase.co/storage/v1/object/public/athar-outputs/sample-episode.mp4";
  const trackARes = await handleDownloadRequest(
    new Request(
      `https://example.pages.dev/api/download?url=${encodeURIComponent(trackAVideoUrl)}&name=${encodeURIComponent("تجربة-أثر")}&ext=mp4`,
      { method: "GET" },
    ),
    {},
    async (url) => {
      assert.equal(url, trackAVideoUrl);
      return makeNonBufferingResponse({
        status: 200,
        headers: { "Content-Length": "9" },
        chunks: ["mp4-bytes"],
      });
    },
  );
  assert.equal(trackARes.status, 200);
  assert.equal(trackARes.headers.get("Content-Type"), "video/mp4");
  assert.equal(trackARes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(
    trackARes.headers.get("Content-Disposition") || "",
    /^attachment; filename="athar-video\.mp4"; filename\*=UTF-8''/,
  );
  assert.equal(await trackARes.text(), "mp4-bytes");

  // 4. SSRF, userinfo, path-traversal, and disallowed-extension blocks (must never fetch upstream)
  const blockedInputs = [
    {
      label: "other GitHub repo",
      url: "https://github.com/attacker/repo/releases/download/x/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "non-release GitHub path",
      url: "https://github.com/mosabking40-svg/motion-studio/raw/main/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "AWS metadata HTTP SSRF",
      url: "http://169.254.169.254/latest/meta-data/",
      expectedStatuses: [400, 403],
    },
    {
      label: "HTTPS IP SSRF",
      url: "https://127.0.0.1/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "HTTPS IPv6 loopback SSRF",
      url: "https://[::1]/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "userinfo @ trap",
      url: "https://github.com@evil.com/mosabking40-svg/motion-studio/releases/download/x/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "empty-username @ trap",
      url: "https://@github.com/mosabking40-svg/motion-studio/releases/download/x/a.mp4",
      expectedStatuses: [403],
    },
    {
      label: "raw path traversal",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/../../evil.mp4",
      expectedStatuses: [403],
    },
    {
      label: "encoded path traversal",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/v1/%2e%2e/%2e%2e/evil.mp4",
      expectedStatuses: [403],
    },
    {
      label: "backslash traversal",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/v1/a%5c..%5cevil.mp4",
      expectedStatuses: [403],
    },
    {
      label: "disallowed .exe extension",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/v1/payload.exe",
      expectedStatuses: [400],
    },
    {
      label: "disallowed .sh extension",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/v1/install.sh",
      expectedStatuses: [400],
    },
    {
      label: "disallowed .exe masked by ?ext=mp4",
      url: "https://github.com/mosabking40-svg/motion-studio/releases/download/v1/payload.exe",
      extParam: "mp4",
      expectedStatuses: [400],
    },
  ];

  for (const item of blockedInputs) {
    let fetchCalled = false;
    const reqUrl = new URL("https://example.pages.dev/api/download");
    reqUrl.searchParams.set("url", item.url);
    if (item.extParam) reqUrl.searchParams.set("ext", item.extParam);

    const res = await handleDownloadRequest(
      new Request(reqUrl.toString(), { method: "GET" }),
      {},
      async () => {
        fetchCalled = true;
        return makeNonBufferingResponse();
      },
    );
    assert.equal(fetchCalled, false, `Must reject ${item.label} before fetching upstream`);
    assert.ok(
      item.expectedStatuses.includes(res.status),
      `Expected ${item.expectedStatuses.join("/")} for ${item.label}, got ${res.status}`,
    );
  }

  // 5. Evil redirect targets must be blocked with 403
  for (const evilTarget of [
    "https://evil.example.com/a.mp4",
    "http://objects.githubusercontent.com/a.mp4",
    "https://169.254.169.254/latest/meta-data/a.mp4",
    "https://objects.githubusercontent.com@evil.com/a.mp4",
  ]) {
    const redirRes = await handleDownloadRequest(
      new Request(
        "https://example.pages.dev/api/download?url=" +
          encodeURIComponent(
            "https://github.com/mosabking40-svg/motion-studio/releases/download/track-b-demo/a.mp4",
          ) +
          "&ext=mp4",
        { method: "GET" },
      ),
      {},
      async (url) => {
        if (url.startsWith("https://github.com/")) {
          return {
            ok: false,
            status: 302,
            headers: new Headers({ Location: evilTarget }),
            body: null,
          };
        }
        throw new Error(`Must NEVER follow evil redirect to ${url}`);
      },
    );
    assert.equal(redirRes.status, 403, `Evil redirect ${evilTarget} must return 403`);
  }
});

test("sql_20261206_channels_and_proposals_isolation_invariants", async () => {
  const sql = await readFile(
    path.join(REPO_ROOT, "supabase/migrations/20261206_track_b_channels_and_proposals.sql"),
    "utf8",
  );
  const trackATables = ["episodes", "episode_analytics", "channel_playbook", "studio_settings"];
  for (const tbl of trackATables) {
    assert.equal(
      new RegExp(`\\b(?:ALTER|DROP)\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?${tbl}\\b`, "i").test(
        sql,
      ),
      false,
      `Must NEVER modify Track-A table ${tbl}`,
    );
  }
  assert.match(sql, /create\s+table\s+if\s+not\s+exists\s+public\.track_b_channel_profiles/i);
  assert.match(sql, /create\s+table\s+if\s+not\s+exists\s+public\.track_b_proposals/i);
  assert.match(sql, /'deep-psychology-en'/);
  assert.match(sql, /'curious-minds-en'/);
  assert.match(sql, /on\s+conflict\s*\(\s*slug\s*\)\s*do\s+nothing/i);
  assert.match(sql, /add\s+column\s+if\s+not\s+exists\s+release_video_url\s+text/i);
});

test("channels_propose_3_critic_and_launch_integration", async () => {
  const backend = createMockBackend({
    geminiHandler: async (rawUrl) => {
      if (rawUrl.includes("gemini-3.5-flash-lite")) {
        return new Response("Rate limit exceeded", { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      topic: "Why Waiting in Slow Lines Feels Twice as Long",
                      episode_slug: "waiting-in-slow-lines-perception",
                      hook_preview:
                        "An empty queue stresses your brain less than a slower moving one behind it. Behavioral experiments explain why occupied time shrinks perceived wait.",
                      outline_chapters: [
                        {
                          chapter_index: 1,
                          title: "The Airport Baggage Paradox",
                          beat_summary: "Houston flyers stopped complaining after walking further.",
                          key_visual: "KineticTitleCard",
                        },
                        {
                          chapter_index: 2,
                          title: "Occupied vs Unoccupied Time",
                          beat_summary: "Attention bandwidth shapes subjective duration.",
                          key_visual: "SplitComparison",
                        },
                      ],
                      critic_summary: {
                        hook_retention_critic: "Concrete airport example locks curiosity immediately.",
                        pacing_clarity_critic: "600s documentary pacing balanced cleanly.",
                        ctr_packaging_critic: "Relatable topic with clear title tension.",
                        overall_score: 94,
                      },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  // Seed vault Gemini key
  backend.vaultRows.push({
    id: "vault-gem-1",
    provider: "gemini",
    key_name: "gem_primary",
    secret_value: "AIzaMockGeminiProposeKey987654",
    priority: 10,
    is_active: true,
  });

  // 1. Write guard requires TRACK_B_ADMIN_PIN
  const unauthChannel = await handleChannelsRequest(
    new Request("https://example.pages.dev/api/track-b/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "history-lens-en",
        name: "History Lens",
        niche: "Micro-history mysteries",
        tone_style: "Crisp investigative narration",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(unauthChannel.status, 401);

  // 2. Create channel profile + patch voice toggle
  const createRes = await handleChannelsRequest(
    new Request("https://example.pages.dev/api/track-b/channels", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        slug: "deep-psychology-en",
        name: "Deep Psychology EN",
        niche: "Behavioral psychology & cognitive biases",
        tone_style: "Analytical documentary narration",
        default_voice_engine: "kokoro",
        default_target_duration_sec: 600,
        learned_rules: [
          "Lead with concrete paradox in first 5 seconds",
          { rule: "Draft ignored rule", status: "rejected" },
        ],
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(createRes.status, 201);
  const createdData = await createRes.json();
  const channelId = createdData.channel.id;
  assert.equal(createdData.channel.default_voice_engine, "kokoro");

  const patchRes = await handleChannelsRequest(
    new Request("https://example.pages.dev/api/track-b/channels", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        id: channelId,
        default_voice_engine: "edge_andrew",
        default_target_duration_sec: 540,
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(patchRes.status, 200);
  const patchedData = await patchRes.json();
  assert.equal(patchedData.channel.default_voice_engine, "edge_andrew");
  assert.equal(patchedData.channel.default_target_duration_sec, 540);

  // 3. Seed an existing episode under this channel & test GET episode_count
  backend.episodes.push({
    id: "ep-existing-1",
    slug: "already-covered-bias",
    topic: "Why Sunk Costs Keep Us Stuck",
    channel_id: channelId,
    created_at: new Date().toISOString(),
  });
  const getChRes = await handleChannelsRequest(
    new Request("https://example.pages.dev/api/track-b/channels", { method: "GET" }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(getChRes.status, 200);
  const getChData = await getChRes.json();
  assert.equal(getChData.channels.length, 1);
  assert.equal(getChData.channels[0].episode_count, 1);

  // 4. POST /api/track-b/propose uses Gemini waterfall + 3-Critic Pass + saves proposal
  assert.deepEqual(GEMINI_MODEL_WATERFALL, [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3-flash-preview",
  ]);
  const propRes = await handleProposeRequest(
    new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        channel_id: channelId,
        optional_seed: "queue psychology",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(propRes.status, 201);
  const propText = await propRes.text();
  assert.equal(propText.includes("AIzaMockGeminiProposeKey987654"), false);
  const propData = JSON.parse(propText);
  assert.equal(propData.ok, true);
  assert.equal(propData.model_used, "gemini-3.5-flash");
  assert.equal(propData.proposal.status, "pending_approval");
  assert.equal(propData.proposal.episode_slug, "waiting-in-slow-lines-perception");

  // Verify Gemini API key was passed in x-goog-api-key header, NEVER query string, and prompt injected learned_rules & avoided covered topic
  assert.equal(backend.geminiCalls.length, 2);
  for (const gc of backend.geminiCalls) {
    assert.equal(gc.url.includes("AIza"), false);
    assert.equal(gc.headers["x-goog-api-key"], "AIzaMockGeminiProposeKey987654");
  }
  const secondPrompt = backend.geminiCalls[1].body.contents[0].parts[0].text;
  assert.match(secondPrompt, /Lead with concrete paradox in first 5 seconds/);
  assert.equal(secondPrompt.includes("Draft ignored rule"), false);
  assert.match(secondPrompt, /Why Sunk Costs Keep Us Stuck/);

  // 5. Produce with channel_id + proposal_id inherits channel defaults & marks proposal 'launched'
  const launchRes = await handleActionsRequest(
    new Request("https://example.pages.dev/api/track-b/actions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        action: "produce",
        channel_id: channelId,
        proposal_id: propData.proposal.id,
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(launchRes.status, 200);
  const launchData = await launchRes.json();
  assert.equal(launchData.ok, true);
  assert.equal(launchData.channel_slug, "deep-psychology-en");
  assert.equal(launchData.proposal_status, "launched");
  assert.equal(backend.proposals[0].status, "launched");

  const ghDispatch = backend.githubCalls[backend.githubCalls.length - 1];
  assert.equal(ghDispatch.body.inputs.channel_slug, "deep-psychology-en");
  assert.equal(ghDispatch.body.inputs.voice_engine, "edge_andrew");
  assert.equal(ghDispatch.body.inputs.target_duration_sec, "540");
});
