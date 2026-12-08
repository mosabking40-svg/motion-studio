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
import { handleEpisodesRequest } from "../functions/api/track-b/episodes.ts";
import {
  GEMINI_MODEL_WATERFALL,
  handleProposeRequest,
  resolveTrackBGeminiKeys,
} from "../functions/api/track-b/propose.ts";
import {
  GEMINI_MODEL_WATERFALL as ANALYTICS_GEMINI_WATERFALL,
  MAX_CHANNEL_LEARNED_RULES,
  MAX_IMAGE_BYTES,
  handleAnalyticsRequest,
} from "../functions/api/track-b/analytics.ts";
import {
  TRACK_B_SAVED_PIN_STORAGE_KEY,
  TrackBApiError,
  clearFailedTrackBEpisodes,
  clearSavedTrackBPin,
  deleteTrackBEpisode,
  formatTrackBErrorAr,
  loadSavedTrackBPin,
  saveTrackBPin,
} from "../src/track_b/api.ts";
import { handleDownloadRequest } from "../functions/api/download.js";
import { onRequest as handleAutopilotProduceRequest } from "../functions/api/autopilot/produce.js";
import { onRequest as handleMediaCandidatesRequest } from "../functions/api/media-candidates.js";
import { safeReadJsonResponse } from "../src/lib/http.ts";
import { buildTrackBVideoPlayUrl } from "../src/track_b/api.ts";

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
  const analyticsReviews = [];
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
        const matchesEpisodeFilters = (row) => {
          const idParam = url.searchParams.get("id") || "";
          if (idParam.startsWith("eq.") && row.id !== idParam.slice(3)) return false;
          const chParam = url.searchParams.get("channel_id") || "";
          if (chParam.startsWith("eq.") && row.channel_id !== chParam.slice(3)) return false;
          const statusParam = url.searchParams.get("status") || "";
          if (statusParam.startsWith("eq.") && row.status !== statusParam.slice(3)) return false;
          return true;
        };

        if (method === "GET") {
          const rows = episodes.filter(matchesEpisodeFilters);
          const limit = Number(url.searchParams.get("limit") || "30");
          const ordered = rows
            .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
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

        if (method === "DELETE") {
          const removed = [];
          for (let i = episodes.length - 1; i >= 0; i -= 1) {
            if (matchesEpisodeFilters(episodes[i])) {
              removed.unshift(episodes[i]);
              episodes.splice(i, 1);
            }
          }
          return jsonRes(removed.map((r) => structuredClone(r)), 200);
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

      if (table === "track_b_analytics_reviews") {
        if (method === "GET") {
          let rows = [...analyticsReviews];
          const idParam = url.searchParams.get("id") || "";
          if (idParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.id === idParam.slice(3));
          }
          const epParam = url.searchParams.get("episode_id") || "";
          if (epParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.episode_id === epParam.slice(3));
          }
          const chParam = url.searchParams.get("channel_id") || "";
          if (chParam.startsWith("eq.")) {
            rows = rows.filter((r) => r.channel_id === chParam.slice(3));
          }
          rows.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
          const limit = Number(url.searchParams.get("limit") || "50");
          return jsonRes(rows.slice(0, limit).map((r) => structuredClone(r)), 200);
        }

        if (method === "POST") {
          const saved = {
            id: makeUuid(),
            created_at: new Date().toISOString(),
            reviewed_at: null,
            ...parsedBody,
          };
          analyticsReviews.push(saved);
          return jsonRes([structuredClone(saved)], 201);
        }

        if (method === "PATCH") {
          const idParam = url.searchParams.get("id") || "";
          const targetId = idParam.startsWith("eq.") ? idParam.slice(3) : "";
          const idx = analyticsReviews.findIndex((r) => r.id === targetId);
          if (idx < 0) return jsonRes([], 200);
          analyticsReviews[idx] = { ...analyticsReviews[idx], ...parsedBody };
          return jsonRes([structuredClone(analyticsReviews[idx])], 200);
        }

        if (method === "DELETE") {
          const epParam = url.searchParams.get("episode_id") || "";
          let targetIds = null;
          if (epParam.startsWith("eq.")) {
            targetIds = new Set([epParam.slice(3)]);
          } else if (epParam.startsWith("in.(") && epParam.endsWith(")")) {
            targetIds = new Set(
              epParam
                .slice(4, -1)
                .split(",")
                .map((s) => decodeURIComponent(s.trim()))
                .filter(Boolean),
            );
          }
          const removed = [];
          if (targetIds) {
            for (let i = analyticsReviews.length - 1; i >= 0; i -= 1) {
              if (targetIds.has(analyticsReviews[i].episode_id)) {
                removed.unshift(analyticsReviews[i]);
                analyticsReviews.splice(i, 1);
              }
            }
          }
          return jsonRes(removed.map((r) => structuredClone(r)), 200);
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
    analyticsReviews,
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
  assert.deepEqual(trackBEntries, [
    "actions.js",
    "analytics.ts",
    "channels.ts",
    "episodes.ts",
    "propose.ts",
    "vault.js",
  ]);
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

  // Verify shared auth import paths, shared Gemini key resolver, & zero-buffering contract
  const vaultSource = await readFile(path.join(trackBFunctionsDir, "vault.js"), "utf8");
  const actionsSource = await readFile(path.join(trackBFunctionsDir, "actions.js"), "utf8");
  const episodesSource = await readFile(path.join(trackBFunctionsDir, "episodes.ts"), "utf8");
  const proposeSource = await readFile(path.join(trackBFunctionsDir, "propose.ts"), "utf8");
  const analyticsSource = await readFile(path.join(trackBFunctionsDir, "analytics.ts"), "utf8");
  const downloadSource = await readFile(path.join(functionsDir, "api/download.js"), "utf8");

  assert.match(vaultSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(actionsSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(episodesSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(proposeSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(analyticsSource, /from\s+"..\/..\/..\/_shared\/track-b-auth\.js"/);
  assert.match(analyticsSource, /resolveTrackBGeminiKeys[\s\S]*from\s+"\.\/propose\.ts"/);
  assert.equal(/function\s+collectGeminiApiKeys/.test(analyticsSource), false);
  assert.equal(/\bBuffer\b/.test(analyticsSource), false, "analytics.ts must NOT use Node Buffer");
  assert.equal(/\bBuffer\b/.test(episodesSource), false, "episodes.ts must NOT use Node Buffer");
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

test("sql_20261206_analytics_learning_isolation_invariants", async () => {
  const sql = await readFile(
    path.join(REPO_ROOT, "supabase/migrations/20261206_track_b_analytics_learning.sql"),
    "utf8",
  );

  // Zero modifications to Track-A tables
  const trackATables = ["episodes", "episode_analytics", "channel_playbook", "studio_settings"];
  for (const tbl of trackATables) {
    assert.equal(
      new RegExp(`\\b(?:ALTER|DROP)\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?${tbl}\\b`, "i").test(
        sql,
      ),
      false,
      `Must NEVER modify Track-A table ${tbl}`,
    );
    assert.equal(
      new RegExp(`\\bON\\s+(?:public\\.)?${tbl}\\b`, "i").test(sql),
      false,
      `Must NEVER add triggers/policies on Track-A table ${tbl}`,
    );
  }

  // Table, FKs, indexes, RLS & zero binary image blobs
  assert.match(sql, /create\s+table\s+if\s+not\s+exists\s+public\.track_b_analytics_reviews/i);
  assert.match(sql, /episode_id\s+uuid\s+not\s+null\s+references\s+public\.track_b_episodes\s*\(\s*id\s*\)\s+on\s+delete\s+cascade/i);
  assert.match(sql, /channel_id\s+uuid\s+references\s+public\.track_b_channel_profiles\s*\(\s*id\s*\)\s+on\s+delete\s+set\s+null/i);
  assert.match(sql, /check\s*\(\s*status\s+in\s*\(\s*'pending_review'\s*,\s*'approved'\s*,\s*'rejected'\s*\)\s*\)/i);
  assert.match(sql, /create\s+index\s+if\s+not\s+exists\s+[a-z0-9_]+\s+on\s+public\.track_b_analytics_reviews\s*\(\s*episode_id\s*,\s*created_at\s+desc\s*\)/i);
  assert.match(sql, /create\s+index\s+if\s+not\s+exists\s+[a-z0-9_]+\s+on\s+public\.track_b_analytics_reviews\s*\(\s*channel_id\s*,\s*status\s*\)/i);
  assert.match(sql, /alter\s+table\s+public\.track_b_analytics_reviews\s+enable\s+row\s+level\s+security/i);
  assert.match(sql, /revoke\s+insert,\s*update,\s*delete,\s*truncate\s+on\s+public\.track_b_analytics_reviews\s+from\s+public,\s*anon,\s*authenticated/i);
  assert.match(sql, /grant\s+all\s+on\s+public\.track_b_analytics_reviews\s+to\s+service_role/i);
  assert.equal(/\bbytea\b|image_base64|screenshot_url/i.test(sql), false, "No binary/image storage in DB");
});

test("analytics_48h_vision_waterfall_validation_approval_and_rejection", async () => {
  assert.deepEqual(ANALYTICS_GEMINI_WATERFALL, [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3-flash-preview",
  ]);
  assert.equal(MAX_IMAGE_BYTES, 4 * 1024 * 1024);
  assert.equal(MAX_CHANNEL_LEARNED_RULES, 20);

  let geminiAttempt = 0;
  const backend = createMockBackend({
    geminiHandler: async (rawUrl, _init, parsedBody) => {
      geminiAttempt += 1;
      if (rawUrl.includes("gemini-3.5-flash-lite")) {
        return new Response("Quota exceeded", { status: 429 });
      }
      if (rawUrl.includes("gemini-3.5-flash")) {
        // Distinguish propose vs analytics call by schema or inline_data part
        const parts = parsedBody?.contents?.[0]?.parts || [];
        const hasInlineImage = parts.some((p) => Boolean(p?.inline_data));
        if (!hasInlineImage) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          topic: "Why Anchoring Biases Salary Offers",
                          episode_slug: "anchoring-biases-salary-offers",
                          hook_preview: "The first number spoken shapes the whole deal.",
                          outline_chapters: [
                            {
                              chapter_index: 1,
                              title: "The Wheel Experiment",
                              beat_summary: "UN estimates shifted with random wheel numbers.",
                              key_visual: "DataBarChart",
                            },
                          ],
                          critic_summary: {
                            hook_retention_critic: "Tight opener.",
                            pacing_clarity_critic: "Balanced.",
                            ctr_packaging_critic: "Clear curiosity.",
                            overall_score: 91,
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
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        extracted_metrics: {
                          ctr_percent: 6.4,
                          avg_retention_percent: 48.2,
                          avg_view_duration: "4:52",
                          spike_moments: ["02:15 experiment reveal spike"],
                          drop_off_moments: ["00:18 slow intro transition dip"],
                        },
                        summary_ar:
                          "المقدمة كانت بطيئة قليلاً في أول 18 ثانية مما جعل بعض المشاهدين يغادرون قبل طرح اللغز الرئيسي. لكن بعد الدقيقة الثانية ارتفع التفاعل بوضوح عند عرض التجربة الواقعية.",
                        proposed_rules: [
                          {
                            id: "rule-hook-1",
                            title_ar: "ابدأ بالمفارقة فوراً في أول 5 ثوانٍ",
                            rule_en: "State the core behavioral paradox within the first 5 seconds",
                            category: "hook",
                            confidence: "high",
                          },
                          {
                            id: "rule-vis-2",
                            title_ar: "أضف كارت بصري عند الدقيقة الأولى",
                            rule_en: "Insert a visual pattern-interrupt comparison card before 00:45",
                            category: "visuals",
                            confidence: "high",
                          },
                          {
                            id: "rule-pack-3",
                            title_ar: "اختصر عنوان الصورة المصغرة",
                            rule_en: "Limit thumbnail overlay text to 3 high-contrast words",
                            category: "packaging",
                            confidence: "medium",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected Gemini model URL: ${rawUrl}`);
    },
  });

  const channelId = "aaaaaaaa-1111-4111-8111-111111111111";
  const episodeId = "bbbbbbbb-2222-4222-8222-222222222222";
  const episodeId2 = "cccccccc-3333-4333-8333-333333333333";

  // Seed 19 existing rules so approving 2 new rules tests dedup + 20-rule cap!
  const seededRules = [];
  for (let i = 1; i <= 18; i += 1) {
    seededRules.push(`Legacy seeded pacing rule ${i}`);
  }
  seededRules.push({
    rule_en: "  STATE THE CORE BEHAVIORAL PARADOX WITHIN THE FIRST 5 SECONDS ",
    title_ar: "قاعدة قديمة مكررة",
    category: "hook",
    source_episode_id: "00000000-0000-4000-8000-000000000001",
    approved_at: "2026-12-01T00:00:00.000Z",
  });

  backend.channels.push({
    id: channelId,
    slug: "deep-psychology-en",
    name: "Deep Psychology EN",
    niche: "Behavioral psychology & cognitive biases",
    tone_style: "Analytical documentary narration",
    pacing_profile: "documentary_8_12m",
    learned_rules: seededRules,
    is_active: true,
  });

  backend.episodes.push({
    id: episodeId,
    slug: "sunk-cost-documentary",
    topic: "Why Humans Refuse to Walk Away From Sunk Costs",
    channel_id: channelId,
    chapters_txt: "00:00 The Ticket Trap\n02:10 The Concorde Fallacy",
    created_at: "2026-12-05T10:00:00.000Z",
  });
  backend.episodes.push({
    id: episodeId2,
    slug: "loss-aversion-documentary",
    topic: "Why Losing Hurts Twice as Much as Winning",
    channel_id: channelId,
    chapters_txt: "00:00 The Coin Flip",
    created_at: "2026-12-06T10:00:00.000Z",
  });

  backend.vaultRows.push({
    id: "dddddddd-4444-4444-8444-444444444444",
    provider: "gemini",
    key_name: "gemini_vision_key",
    secret_value: "AIzaMockVisionSecretKey99887766",
    priority: 5,
    is_active: true,
  });

  // 1. Auth protection: POST & PATCH without passphrase -> 401
  const tinyPngRawBase64 = btoa("fake-png-header-bytes-for-vision-test");
  const unauthPost = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        episode_id: episodeId,
        image_base64: tinyPngRawBase64,
        mime_type: "image/png",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(unauthPost.status, 401);

  const unauthPatch = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        review_id: "eeeeeeee-5555-4555-8555-555555555555",
        decision: "approve",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(unauthPatch.status, 401);
  assert.equal(backend.geminiCalls.length, 0);

  // 2. MIME & size validation
  const badMimeRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: episodeId,
        image_base64: tinyPngRawBase64,
        mime_type: "image/gif",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(badMimeRes.status, 400);

  const badBase64Res = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: episodeId,
        image_base64: "data:image/png;base64,not!valid*base64$$$",
        mime_type: "image/png",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(badBase64Res.status, 400);

  // Oversized image (> 4 MB decoded): 4,194,306 bytes -> 5,592,408 base64 chars
  const overLimitBase64 = "A".repeat(Math.ceil((MAX_IMAGE_BYTES + 3) / 3) * 4);
  const oversizeRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: episodeId,
        image_base64: overLimitBase64,
        mime_type: "image/jpeg",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(oversizeRes.status, 413);
  assert.equal(backend.geminiCalls.length, 0);

  // 3. Valid POST with data:image/png;base64, prefix -> stripped cleanly, waterfall 3.5-flash-lite -> 3.5-flash
  const postRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: episodeId,
        image_base64: `data:image/png;base64,${tinyPngRawBase64}`,
        mime_type: "image/png",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(postRes.status, 201);
  const postText = await postRes.text();
  assert.equal(postText.includes("AIzaMockVisionSecretKey99887766"), false);
  const postData = JSON.parse(postText);
  assert.equal(postData.ok, true);
  assert.equal(postData.model_used, "gemini-3.5-flash");
  assert.equal(postData.review.status, "pending_review");
  assert.equal(postData.review.channel_id, channelId);
  assert.equal(postData.review.extracted_metrics.ctr_percent, 6.4);
  assert.equal(postData.review.proposed_rules.length, 3);

  // Inspect Gemini Vision inline_data payload + x-goog-api-key header + episode context prompt
  assert.equal(backend.geminiCalls.length, 2);
  for (const gc of backend.geminiCalls) {
    assert.equal(gc.url.includes("AIza"), false);
    assert.equal(gc.headers["x-goog-api-key"], "AIzaMockVisionSecretKey99887766");
    const parts = gc.body.contents[0].parts;
    assert.match(parts[0].text, /Why Humans Refuse to Walk Away From Sunk Costs/);
    assert.match(parts[0].text, /02:10 The Concorde Fallacy/);
    assert.deepEqual(parts[1], {
      inline_data: {
        mime_type: "image/png",
        data: tinyPngRawBase64,
      },
    });
  }

  // 4. Create a second review (image/webp) and test GET filtering + desc ordering
  const postRes2 = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: episodeId2,
        image_base64: `data:image/webp;base64,${tinyPngRawBase64}`,
        mime_type: "image/webp",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(postRes2.status, 201);
  const postData2 = await postRes2.json();

  // Make timestamps deterministically distinct for created_at desc assertion
  backend.analyticsReviews[0].created_at = "2026-12-06T12:00:00.000Z";
  backend.analyticsReviews[1].created_at = "2026-12-06T12:05:00.000Z";

  const getByChannelRes = await handleAnalyticsRequest(
    new Request(`https://example.pages.dev/api/track-b/analytics?channel_id=${channelId}`, {
      method: "GET",
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(getByChannelRes.status, 200);
  const getByChannelData = await getByChannelRes.json();
  assert.equal(getByChannelData.reviews.length, 2);
  assert.equal(getByChannelData.reviews[0].id, postData2.review.id);
  assert.equal(getByChannelData.reviews[1].id, postData.review.id);

  const getByEpRes = await handleAnalyticsRequest(
    new Request(`https://example.pages.dev/api/track-b/analytics?episode_id=${episodeId}`, {
      method: "GET",
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(getByEpRes.status, 200);
  const getByEpData = await getByEpRes.json();
  assert.equal(getByEpData.reviews.length, 1);
  assert.equal(getByEpData.reviews[0].episode_id, episodeId);

  // 5. PATCH reject on review #2: marks rejected, sets reviewed_at, leaves channel learned_rules untouched
  const beforeRejectRules = structuredClone(backend.channels[0].learned_rules);
  const rejectRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        review_id: postData2.review.id,
        decision: "reject",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(rejectRes.status, 200);
  const rejectData = await rejectRes.json();
  assert.equal(rejectData.ok, true);
  assert.equal(rejectData.review.status, "rejected");
  assert.ok(rejectData.review.reviewed_at);
  assert.deepEqual(backend.channels[0].learned_rules, beforeRejectRules);

  // 6. PATCH approve on review #1 (all 3 proposed rules -> 18 legacy + 1 deduped + 2 new = 21 -> capped at 20!)
  const approveRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        review_id: postData.review.id,
        decision: "approve",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(approveRes.status, 200);
  const approveData = await approveRes.json();
  assert.equal(approveData.ok, true);
  assert.equal(approveData.review.status, "approved");
  assert.deepEqual(approveData.review.approved_rule_ids, [
    "rule-hook-1",
    "rule-vis-2",
    "rule-pack-3",
  ]);
  assert.ok(approveData.review.reviewed_at);
  assert.equal(approveData.learned_rules_count, 20);

  const storedRules = backend.channels[0].learned_rules;
  assert.equal(storedRules.length, 20);
  // Oldest legacy rule ("Legacy seeded pacing rule 1") was evicted by the 20-rule cap
  assert.equal(storedRules.includes("Legacy seeded pacing rule 1"), false);
  assert.equal(storedRules.includes("Legacy seeded pacing rule 2"), true);

  // All 3 newly approved structured rules are present at the tail with exact shape & zero duplicates
  const tailThree = storedRules.slice(-3);
  assert.deepEqual(
    tailThree.map((r) => r.rule_en),
    [
      "State the core behavioral paradox within the first 5 seconds",
      "Insert a visual pattern-interrupt comparison card before 00:45",
      "Limit thumbnail overlay text to 3 high-contrast words",
    ],
  );
  for (const r of tailThree) {
    assert.equal(r.source_episode_id, episodeId);
    assert.ok(r.title_ar);
    assert.ok(["hook", "pacing", "visuals", "packaging"].includes(r.category));
    assert.ok(r.approved_at);
  }
  // Duplicate old version of rule-hook-1 was removed
  const matchingHookCount = storedRules.filter((entry) => {
    const txt = typeof entry === "string" ? entry : entry.rule_en;
    return txt.trim().toLowerCase() === "state the core behavioral paradox within the first 5 seconds";
  }).length;
  assert.equal(matchingHookCount, 1);

  // 7. Verify selected_rule_ids subset approval + propose.ts consumes rule_en cleanly
  const propRes = await handleProposeRequest(
    new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        channel_id: channelId,
        optional_seed: "salary anchoring",
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(propRes.status, 201);
  const lastPrompt = backend.geminiCalls[backend.geminiCalls.length - 1].body.contents[0].parts[0].text;
  assert.match(lastPrompt, /Insert a visual pattern-interrupt comparison card before 00:45/);

  // Test subset selection via selected_rule_ids on review #2
  const subsetApproveRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        review_id: postData2.review.id,
        decision: "approve",
        selected_rule_ids: ["rule-vis-2"],
      }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(subsetApproveRes.status, 200);
  const subsetData = await subsetApproveRes.json();
  assert.deepEqual(subsetData.review.approved_rule_ids, ["rule-vis-2"]);
  assert.equal(subsetData.learned_rules_count, 20);
  assert.ok(geminiAttempt >= 4);
});

test("unified_gemini_key_resolution_and_device_pin_persistence", async () => {
  const trackAGeminiKey = "AIzaTrackAServerEnvPrimaryKey001";
  const envFallbackKey2 = "AIzaTrackBEnvFallbackKey000002";
  const envGoogleKey = "AIzaTrackBGoogleApiEnvKey000003";
  const headerGeminiKey = "AIzaClientHeaderOptionalKey0004";
  const vaultBackupKey = "AIzaVaultLastResortBackupKey005";

  // 1. Direct resolver order: env (GEMINI_API_KEY -> GEMINI_API_KEY_2 -> GOOGLE_API_KEY) -> X-Track-B-Gemini-Key -> track_b_vault
  const backend = createMockBackend();
  backend.vaultRows.push(
    {
      id: "v-1",
      provider: "gemini",
      key_name: "vault_backup_1",
      secret_value: vaultBackupKey,
      priority: 20,
      is_active: true,
    },
    {
      id: "v-dup",
      provider: "gemini",
      key_name: "vault_dup_of_env",
      secret_value: trackAGeminiKey,
      priority: 5,
      is_active: true,
    },
  );

  const orderedKeys = await resolveTrackBGeminiKeys({
    supa: {
      url: TEST_ENV_BASE.SUPABASE_URL,
      serviceRoleKey: TEST_ENV_BASE.SUPABASE_SERVICE_ROLE_KEY,
      anonKey: "",
      configured: true,
    },
    env: {
      ...TEST_ENV_BASE,
      GEMINI_API_KEY: trackAGeminiKey,
      GEMINI_API_KEY_2: envFallbackKey2,
      GOOGLE_API_KEY: envGoogleKey,
    },
    request: new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "X-Track-B-Gemini-Key": headerGeminiKey,
      },
    }),
    fetchImpl: backend.fetchImpl,
  });

  assert.deepEqual(orderedKeys, [
    trackAGeminiKey,
    envFallbackKey2,
    envGoogleKey,
    headerGeminiKey,
    vaultBackupKey,
  ]);

  // Invalid multiline header must be ignored safely
  const sanitizedKeys = await resolveTrackBGeminiKeys({
    supa: { url: "", serviceRoleKey: "", anonKey: "", configured: false },
    env: {},
    request: {
      headers: new Map([["x-track-b-gemini-key", "AIzaInjected\r\nEvilHeader"]]),
    },
    fetchImpl: backend.fetchImpl,
  });
  assert.deepEqual(sanitizedKeys, []);

  // 2. End-to-end propose.ts & analytics.ts work with ONLY Track-A's env.GEMINI_API_KEY and an empty track_b_vault
  const emptyVaultBackend = createMockBackend({
    geminiHandler: async (_rawUrl, _init, parsedBody) => {
      const parts = parsedBody?.contents?.[0]?.parts || [];
      const isVision = parts.some((p) => Boolean(p?.inline_data));
      if (isVision) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        extracted_metrics: {
                          ctr_percent: 7.1,
                          avg_retention_percent: 51.4,
                          avg_view_duration: "5:10",
                          spike_moments: ["01:20 paradox payoff"],
                          drop_off_moments: [],
                        },
                        summary_ar: "أداء ممتاز في الهوك الأول مع احتفاظ مستقر.",
                        proposed_rules: [
                          {
                            id: "rule-1",
                            title_ar: "استمر على افتتاحية المفارقة",
                            rule_en: "Keep leading with a sharp empirical paradox in 5 seconds",
                            category: "hook",
                            confidence: "high",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      topic: "Why Choice Overload Paralyzes Decisions",
                      episode_slug: "choice-overload-decisions",
                      hook_preview: "Twenty-four jams sold fewer jars than six.",
                      outline_chapters: [
                        {
                          chapter_index: 1,
                          title: "The Jam Study",
                          beat_summary: "Iyengar & Lepper grocery booth test.",
                          key_visual: "SplitComparison",
                        },
                      ],
                      critic_summary: {
                        hook_retention_critic: "Crisp hook.",
                        pacing_clarity_critic: "Clean pacing.",
                        ctr_packaging_critic: "High curiosity.",
                        overall_score: 93,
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

  const chId = "11111111-aaaa-4aaa-8aaa-111111111111";
  const epId = "22222222-bbbb-4bbb-8bbb-222222222222";
  emptyVaultBackend.channels.push({
    id: chId,
    slug: "deep-psychology-en",
    name: "Deep Psychology EN",
    niche: "Behavioral psychology",
    tone_style: "Analytical documentary",
    pacing_profile: "documentary_8_12m",
    learned_rules: [],
    is_active: true,
  });
  emptyVaultBackend.episodes.push({
    id: epId,
    slug: "choice-overload-decisions",
    topic: "Why Choice Overload Paralyzes Decisions",
    channel_id: chId,
    chapters_txt: "00:00 The Jam Study",
    created_at: new Date().toISOString(),
  });

  const envWithTrackAKey = {
    ...TEST_ENV_BASE,
    GEMINI_API_KEY: trackAGeminiKey,
  };

  const proposeRes = await handleProposeRequest(
    new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ channel_id: chId }),
    }),
    envWithTrackAKey,
    emptyVaultBackend.fetchImpl,
  );
  assert.equal(proposeRes.status, 201);
  assert.equal((await proposeRes.text()).includes(trackAGeminiKey), false);
  assert.equal(emptyVaultBackend.geminiCalls[0].headers["x-goog-api-key"], trackAGeminiKey);

  const tinyPngBase64 = btoa("fake-png-bytes-for-track-a-key-test");
  const analyticsRes = await handleAnalyticsRequest(
    new Request("https://example.pages.dev/api/track-b/analytics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({
        episode_id: epId,
        image_base64: tinyPngBase64,
        mime_type: "image/png",
      }),
    }),
    envWithTrackAKey,
    emptyVaultBackend.fetchImpl,
  );
  assert.equal(analyticsRes.status, 201);
  assert.equal((await analyticsRes.text()).includes(trackAGeminiKey), false);
  assert.equal(emptyVaultBackend.geminiCalls[1].headers["x-goog-api-key"], trackAGeminiKey);

  // 3. Failover test: if Track-A env key hits 429, seamlessly falls back to X-Track-B-Gemini-Key and scrubs both keys on error
  const failoverBackend = createMockBackend({
    geminiHandler: async (_rawUrl, init) => {
      const usedKey = init?.headers?.["x-goog-api-key"];
      if (usedKey === trackAGeminiKey) {
        return new Response(`Rate limit on ${trackAGeminiKey}`, { status: 429 });
      }
      if (usedKey === headerGeminiKey) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        topic: "Fallback Header Success Topic",
                        episode_slug: "fallback-header-success",
                        hook_preview: "Header key recovered seamlessly.",
                        outline_chapters: [
                          {
                            chapter_index: 1,
                            title: "Chapter One",
                            beat_summary: "Summary",
                            key_visual: "KineticTitleCard",
                          },
                        ],
                        critic_summary: {
                          hook_retention_critic: "Good",
                          pacing_clarity_critic: "Good",
                          ctr_packaging_critic: "Good",
                          overall_score: 90,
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
      }
      return new Response("Unexpected key", { status: 500 });
    },
  });
  failoverBackend.channels.push({
    id: chId,
    slug: "deep-psychology-en",
    name: "Deep Psychology EN",
    niche: "Behavioral psychology",
    tone_style: "Analytical documentary",
    pacing_profile: "documentary_8_12m",
    learned_rules: [],
    is_active: true,
  });

  const failoverRes = await handleProposeRequest(
    new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
        "X-Track-B-Gemini-Key": headerGeminiKey,
      },
      body: JSON.stringify({ channel_id: chId }),
    }),
    envWithTrackAKey,
    failoverBackend.fetchImpl,
  );
  assert.equal(failoverRes.status, 201);
  assert.equal(failoverBackend.geminiCalls[0].headers["x-goog-api-key"], trackAGeminiKey);
  assert.equal(failoverBackend.geminiCalls[1].headers["x-goog-api-key"], headerGeminiKey);

  // 4. Missing Gemini credentials across all tiers returns 503
  const missingKeyPropose = await handleProposeRequest(
    new Request("https://example.pages.dev/api/track-b/propose", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ channel_id: chId }),
    }),
    TEST_ENV_BASE,
    failoverBackend.fetchImpl,
  );
  assert.equal(missingKeyPropose.status, 503);

  // 5. Device PIN persistence helpers & 401/403 auth error classification
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
  };
  try {
    assert.equal(TRACK_B_SAVED_PIN_STORAGE_KEY, "track_b_saved_pin");
    assert.equal(loadSavedTrackBPin(), "");
    saveTrackBPin("my-saved-admin-pin-2026");
    assert.equal(store.get("track_b_saved_pin"), "my-saved-admin-pin-2026");
    assert.equal(loadSavedTrackBPin(), "my-saved-admin-pin-2026");
    clearSavedTrackBPin();
    assert.equal(loadSavedTrackBPin(), "");
  } finally {
    globalThis.window = prevWindow;
  }

  const err401 = formatTrackBErrorAr(new TrackBApiError("Unauthorized", { status: 401 }));
  const err403 = formatTrackBErrorAr(new TrackBApiError("Forbidden", { status: 403 }));
  assert.equal(err401.isAuthError, true);
  assert.equal(err403.isAuthError, true);

  // 6. Track-B UI clutter removal & device PIN copy verification
  const studioPageSrc = await readFile(
    path.join(REPO_ROOT, "web/src/track_b/TrackBStudioPage.tsx"),
    "utf8",
  );
  const drawersSrc = await readFile(
    path.join(REPO_ROOT, "web/src/track_b/TrackBChannelDrawers.tsx"),
    "utf8",
  );
  const vaultPanelSrc = await readFile(
    path.join(REPO_ROOT, "web/src/track_b/TrackBVaultPanel.tsx"),
    "utf8",
  );

  assert.equal(studioPageSrc.includes("خزنة المفاتيح البديلة"), false);
  assert.match(studioPageSrc, /loadSavedTrackBPin/);
  assert.match(studioPageSrc, /saveTrackBPin/);
  assert.match(studioPageSrc, /clearSavedTrackBPin/);
  assert.match(studioPageSrc, /مفعّلة على هذا الجهاز/);
  assert.match(studioPageSrc, /قفل الجلسة/);
  assert.match(drawersSrc, /المفاتيح الاحتياطية/);
  assert.equal(vaultPanelSrc.includes("في الذاكرة فقط"), false);
  assert.equal(vaultPanelSrc.includes("لن يتم حفظ الرمز في المتصفح أبداً"), false);
  assert.match(vaultPanelSrc, /تم حفظ الدخول على هذا الجهاز/);

  const episodeListSrc = await readFile(
    path.join(REPO_ROOT, "web/src/track_b/TrackBEpisodeList.tsx"),
    "utf8",
  );
  assert.match(episodeListSrc, /deleteTrackBEpisode/);
  assert.match(episodeListSrc, /clearFailedTrackBEpisodes/);
  assert.match(episodeListSrc, /حذف الفاشلة/);
  assert.match(episodeListSrc, /عرض السجل التقني/);
  assert.match(episodeListSrc, /ضغط مؤقت على خوادم Gemini/);
  assert.equal(/\bwindow\.alert\s*\(/.test(episodeListSrc), false);
});

test("episodes_delete_pin_guard_single_and_bulk_failed_cleanup", async () => {
  const backend = createMockBackend();
  const chA = "11111111-1111-4111-8111-111111111111";
  const chB = "22222222-2222-4222-8222-222222222222";
  const epFailA1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const epFailA2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const epReadyA3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  const epFailB1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const epCancelB2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

  backend.episodes.push(
    {
      id: epFailA1,
      slug: "fail-a-1",
      topic: "Failed Episode A1",
      channel_id: chA,
      status: "failed",
      error_log: "HTTP 503 UNAVAILABLE",
      created_at: "2026-12-08T01:00:00.000Z",
    },
    {
      id: epFailA2,
      slug: "fail-a-2",
      topic: "Failed Episode A2",
      channel_id: chA,
      status: "failed",
      error_log: "TimeoutError: The read operation timed out",
      created_at: "2026-12-08T02:00:00.000Z",
    },
    {
      id: epReadyA3,
      slug: "ready-a-3",
      topic: "Ready Episode A3",
      channel_id: chA,
      status: "ready",
      created_at: "2026-12-08T03:00:00.000Z",
    },
    {
      id: epFailB1,
      slug: "fail-b-1",
      topic: "Failed Episode B1",
      channel_id: chB,
      status: "failed",
      error_log: "HTTP 503 UNAVAILABLE",
      created_at: "2026-12-08T04:00:00.000Z",
    },
    {
      id: epCancelB2,
      slug: "cancel-b-2",
      topic: "Cancelled Episode B2",
      channel_id: chB,
      status: "cancelled",
      created_at: "2026-12-08T05:00:00.000Z",
    },
  );

  backend.analyticsReviews.push(
    {
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
      episode_id: epFailA1,
      channel_id: chA,
      status: "pending_review",
      created_at: "2026-12-08T01:10:00.000Z",
    },
    {
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2",
      episode_id: epFailB1,
      channel_id: chB,
      status: "pending_review",
      created_at: "2026-12-08T04:10:00.000Z",
    },
  );

  // 1. Non-DELETE method rejected with 405
  const getRes = await handleEpisodesRequest(
    new Request("https://example.pages.dev/api/track-b/episodes", { method: "GET" }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(getRes.status, 405);

  // 2. Missing or wrong passphrase must fail closed with 401 and delete nothing
  const unauthRes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?episode_id=${epFailA1}`, {
      method: "DELETE",
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(unauthRes.status, 401);
  assert.equal(backend.episodes.length, 5);

  const wrongPinRes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?channel_id=${chA}&status=failed`, {
      method: "DELETE",
      headers: { "X-Track-B-Passphrase": "wrong-pin-attempt-1" },
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(wrongPinRes.status, 401);
  assert.equal(backend.episodes.length, 5);

  // 3. Guard prevents permanently deleting non-failed/non-cancelled (ready) episodes
  const readyGuardRes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?episode_id=${epReadyA3}`, {
      method: "DELETE",
      headers: { "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN },
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(readyGuardRes.status, 409);
  assert.equal(backend.episodes.some((ep) => ep.id === epReadyA3), true);

  // 4. Single failed episode deletion via query param removes episode + dependent reviews
  const singleDelRes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?episode_id=${epFailA1}`, {
      method: "DELETE",
      headers: { "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN },
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(singleDelRes.status, 200);
  const singleDelData = await singleDelRes.json();
  assert.deepEqual(singleDelData, { ok: true, deleted_ids: [epFailA1] });
  assert.equal(backend.episodes.some((ep) => ep.id === epFailA1), false);
  assert.equal(backend.analyticsReviews.some((r) => r.episode_id === epFailA1), false);

  // 5. Single cancelled episode deletion via JSON body { episode_id }
  const cancelBodyDelRes = await handleEpisodesRequest(
    new Request("https://example.pages.dev/api/track-b/episodes", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ episode_id: epCancelB2 }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(cancelBodyDelRes.status, 200);
  assert.deepEqual(await cancelBodyDelRes.json(), { ok: true, deleted_ids: [epCancelB2] });
  assert.equal(backend.episodes.some((ep) => ep.id === epCancelB2), false);

  // 6. Bulk failed cleanup for channel A deletes ONLY failed episodes in channel A
  const bulkChARes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?channel_id=${chA}&status=failed`, {
      method: "DELETE",
      headers: { "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN },
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(bulkChARes.status, 200);
  const bulkChAData = await bulkChARes.json();
  assert.equal(bulkChAData.ok, true);
  assert.equal(bulkChAData.deleted_count, 1);
  assert.equal(backend.episodes.some((ep) => ep.id === epFailA2), false);
  assert.equal(backend.episodes.some((ep) => ep.id === epReadyA3), true);
  assert.equal(backend.episodes.some((ep) => ep.id === epFailB1), true);

  // 7. Bulk failed cleanup across all channels via JSON body { delete_all_failed: true }
  const bulkAllRes = await handleEpisodesRequest(
    new Request("https://example.pages.dev/api/track-b/episodes", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN,
      },
      body: JSON.stringify({ delete_all_failed: true }),
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(bulkAllRes.status, 200);
  const bulkAllData = await bulkAllRes.json();
  assert.equal(bulkAllData.ok, true);
  assert.equal(bulkAllData.deleted_count, 1);
  assert.equal(backend.episodes.some((ep) => ep.id === epFailB1), false);
  assert.equal(backend.analyticsReviews.some((r) => r.episode_id === epFailB1), false);
  assert.deepEqual(backend.episodes.map((ep) => ep.id), [epReadyA3]);

  // 8. Subsequent bulk cleanup returns deleted_count: 0 cleanly
  const emptyBulkRes = await handleEpisodesRequest(
    new Request(`https://example.pages.dev/api/track-b/episodes?channel_id=${chA}&status=failed`, {
      method: "DELETE",
      headers: { "X-Track-B-Passphrase": TEST_ENV_BASE.TRACK_B_ADMIN_PIN },
    }),
    TEST_ENV_BASE,
    backend.fetchImpl,
  );
  assert.equal(emptyBulkRes.status, 200);
  assert.equal((await emptyBulkRes.json()).deleted_count, 0);

  // 9. Client helpers deleteTrackBEpisode(episodeId, pin) and clearFailedTrackBEpisodes(channelId, pin)
  const prevFetch = globalThis.fetch;
  const clientCalls = [];
  globalThis.fetch = async (url, init = {}) => {
    clientCalls.push({ url: String(url), method: init.method, headers: init.headers });
    const req = new Request(new URL(String(url), "https://example.pages.dev").toString(), init);
    return handleEpisodesRequest(req, TEST_ENV_BASE, backend.fetchImpl);
  };
  try {
    backend.episodes.push(
      {
        id: epFailA1,
        slug: "fail-a-client-1",
        topic: "Client Delete Single",
        channel_id: chA,
        status: "failed",
        created_at: "2026-12-08T06:00:00.000Z",
      },
      {
        id: epFailA2,
        slug: "fail-a-client-2",
        topic: "Client Delete Bulk",
        channel_id: chA,
        status: "failed",
        created_at: "2026-12-08T07:00:00.000Z",
      },
    );

    const singleClientRes = await deleteTrackBEpisode(epFailA1, TEST_ENV_BASE.TRACK_B_ADMIN_PIN);
    assert.equal(singleClientRes.ok, true);
    assert.deepEqual(singleClientRes.deleted_ids, [epFailA1]);

    const clearClientRes = await clearFailedTrackBEpisodes(chA, TEST_ENV_BASE.TRACK_B_ADMIN_PIN);
    assert.equal(clearClientRes.ok, true);
    assert.equal(clearClientRes.deleted_count, 1);

    assert.equal(clientCalls[0].method, "DELETE");
    assert.match(clientCalls[0].url, new RegExp(`^/api/track-b/episodes\\?episode_id=${epFailA1}$`));
    assert.equal(clientCalls[0].headers["X-Track-B-Passphrase"], TEST_ENV_BASE.TRACK_B_ADMIN_PIN);

    assert.equal(clientCalls[1].method, "DELETE");
    assert.match(clientCalls[1].url, /^\/api\/track-b\/episodes\?status=failed&channel_id=/);
    assert.equal(clientCalls[1].headers["X-Track-B-Passphrase"], TEST_ENV_BASE.TRACK_B_ADMIN_PIN);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("Cloudflare Pages Functions hygiene: zero Node-only or cross-boundary imports outside web/", async () => {
  const functionsRoot = path.join(REPO_ROOT, "web", "functions");
  const webRoot = path.join(REPO_ROOT, "web");

  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    const out = [];
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        out.push(...(await walk(full)));
      } else if (/\.(js|mjs|ts)$/.test(ent.name)) {
        out.push(full);
      }
    }
    return out;
  }

  const files = await walk(functionsRoot);
  assert.ok(files.length >= 10, `Expected Pages functions files under ${functionsRoot}`);

  const importRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
  const nodeBuiltinRe = /^(?:node:|fs|path|child_process|os|crypto|http|https|stream|util|zlib|net|tls|dns|readline|worker_threads|vm|v8|module|process)(?:\/|$)/;

  for (const file of files) {
    const src = await readFile(file, "utf8");
    for (const match of src.matchAll(importRe)) {
      const spec = match[1] || match[2] || "";
      assert.equal(
        nodeBuiltinRe.test(spec),
        false,
        `Forbidden Node-only import '${spec}' in Cloudflare Function: ${path.relative(REPO_ROOT, file)}`,
      );
      if (spec.startsWith(".")) {
        const resolved = path.resolve(path.dirname(file), spec);
        const relToWeb = path.relative(webRoot, resolved);
        assert.equal(
          relToWeb.startsWith("..") || path.isAbsolute(relToWeb),
          false,
          `Cross-boundary import escaping web/ (${spec} -> ${relToWeb}) in ${path.relative(REPO_ROOT, file)}`,
        );
      }
    }
  }
});

test("Track-A safeReadJsonResponse & JSON-only Pages handlers never expose <!DOCTYPE HTML", async () => {
  const htmlRes = new Response("<!DOCTYPE html><html><body>SPA Fallback</body></html>", {
    status: 200,
    headers: { "Content-Type": "text/html" },
  });
  await assert.rejects(
    safeReadJsonResponse(htmlRes, "/api/autopilot/produce"),
    (err) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes("/api/autopilot/produce"));
      assert.ok(err.message.includes("HTML"));
      assert.equal(err.message.includes("Unexpected token"), false);
      return true;
    },
  );

  const okRes = new Response(JSON.stringify({ ok: true, id: 42 }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
  const parsedOk = await safeReadJsonResponse(okRes, "/api/autopilot/produce");
  assert.deepEqual(parsedOk, { ok: true, id: 42 });

  const produceGetRes = await handleAutopilotProduceRequest({
    request: new Request("https://example.pages.dev/api/autopilot/produce", { method: "GET" }),
    env: {},
  });
  assert.equal(produceGetRes.status, 405);
  assert.match(produceGetRes.headers.get("content-type") || "", /application\/json/);
  assert.deepEqual(await produceGetRes.json(), { ok: false, error: "Method Not Allowed" });

  const produceFallbackRes = await handleAutopilotProduceRequest({
    request: new Request("https://example.pages.dev/api/autopilot/produce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ episodes: [], coveredTitles: [], playbook: {} }),
    }),
    env: {},
  });
  assert.equal(produceFallbackRes.status, 501);
  assert.match(produceFallbackRes.headers.get("content-type") || "", /application\/json/);
  const produceFallbackJson = await produceFallbackRes.json();
  assert.equal(produceFallbackJson.ok, false);
  assert.equal(produceFallbackJson.fallbackToActions, true);

  const mediaGetRes = await handleMediaCandidatesRequest({
    request: new Request("https://example.pages.dev/api/media-candidates", { method: "GET" }),
    env: {},
  });
  assert.equal(mediaGetRes.status, 405);
  assert.match(mediaGetRes.headers.get("content-type") || "", /application\/json/);
  assert.deepEqual(await mediaGetRes.json(), { ok: false, error: "Method Not Allowed" });
});

test("Track-B delivery: inline /api/download video streaming, 1-click UI, and dual 1280x720 thumbnail workflow", async () => {
  const upstreamUrl =
    "https://github.com/mosabking40-svg/motion-studio/releases/download/track-b-demo/demo.mp4";
  const mockFetch = async () =>
    new Response("MP4DATA", {
      status: 200,
      headers: { "content-length": "7", "accept-ranges": "bytes" },
    });

  const inlineRes = await handleDownloadRequest(
    new Request(
      `https://example.pages.dev/api/download?url=${encodeURIComponent(upstreamUrl)}&name=demo&ext=mp4&inline=1`,
    ),
    {},
    mockFetch,
  );
  assert.equal(inlineRes.status, 200);
  assert.match(inlineRes.headers.get("content-disposition") || "", /^inline;/);

  const playUrl = buildTrackBVideoPlayUrl(upstreamUrl, "demo");
  assert.match(playUrl, /^\/api\/download\?/);
  assert.match(playUrl, /inline=1/);

  const wfSrc = await readFile(path.join(REPO_ROOT, ".github/workflows/track-b-render.yml"), "utf8");
  assert.ok(wfSrc.includes("thumbnail_a.png"));
  assert.ok(wfSrc.includes("thumbnail_b.png"));
  assert.ok(wfSrc.includes("continue-on-error: true"));
  assert.ok(wfSrc.includes("thumbnail_a_url"));
  assert.ok(wfSrc.includes("thumbnail_b_url"));

  const studioSrc = await readFile(path.join(REPO_ROOT, "web/src/track_b/TrackBStudioPage.tsx"), "utf8");
  const proposalCardSrc = await readFile(path.join(REPO_ROOT, "web/src/track_b/TrackBProposalCard.tsx"), "utf8");
  const episodeListSrc = await readFile(path.join(REPO_ROOT, "web/src/track_b/TrackBEpisodeList.tsx"), "utf8");
  assert.ok(studioSrc.includes("track_b_saved_pin") || studioSrc.includes("saveTrackBPin"));
  assert.ok(proposalCardSrc.includes("أنتج الحلقة القادمة بضغطة واحدة"));
  assert.ok(episodeListSrc.includes("تحميل الغلاف PNG"));
  assert.ok(episodeListSrc.includes("الكلمات المفتاحية (YouTube Tags)"));
  assert.ok(episodeListSrc.includes("أول تعليق مثبّت (Pinned Comment)"));
});
