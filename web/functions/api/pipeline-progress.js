import {
  jsonResponse,
  resolveGithubEffective,
  resolveSupabaseReadKey,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  scrubSecretText,
  supabaseRestRequest,
} from "../../_shared/editorial-helpers.js";
import { UUID_RE } from "../../_shared/track-b-auth.js";

const ACTIVE_GH_STATUSES = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);
const COMPLETED_EP_STATUSES = new Set(["completed", "ready", "done", "rendered", "published"]);
const CANCELLED_EP_STATUSES = new Set(["cancelled", "canceled"]);
const ACTIVE_EP_STATUSES = new Set(["drafting", "rendering", "script_ready", "in_progress", "queued", "processing", "pending", "generating", "running"]);
const STUCK_EPISODE_STATUSES = [
  "queued",
  "pending",
  "drafting",
  "generating",
  "rendering",
  "running",
  "in_progress",
  "processing",
];

const MAX_STALE_RUN_AGE_MS = 30 * 60 * 1000; // 30 minutes upper bound for live runs
const MAX_REASONABLE_ELAPSED_SEC = 7200; // 2 hours upper safety bound against stale timestamps

function parseValidIsoMs(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{10,16}$/.test(str)) {
    const n = Number(str);
    return n > 1e12 ? n : n * 1000;
  }
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? ms : null;
}

function pickNonEmpty(...vals) {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function normalizeImageUrl(raw) {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;
  if (/avatar[-_ ]?placeholder|default[-_ ]?user|fallback[-_ ]?motif|procedural[-_ ]?svg/i.test(t)) {
    return null;
  }
  if (t.startsWith("https://") || t.startsWith("http://") || t.startsWith("data:image/") || t.startsWith("/")) {
    return t;
  }
  return null;
}

export function normalizeEpisodeSummary(ep) {
  if (!ep || typeof ep !== "object") return null;
  const sj = ep.script_json && typeof ep.script_json === "object" ? ep.script_json : {};
  const blueprintId =
    pickNonEmpty(ep.blueprint_id, sj.blueprint_id) ||
    (String(ep.platform || "").toLowerCase() === "youtube" ? "athar_youtube_ar" : "athar_tiktok_ar");
  const platform =
    blueprintId === "athar_youtube_ar" || String(ep.platform || "").toLowerCase() === "youtube"
      ? "youtube"
      : "tiktok";
  const aspectRatio = platform === "youtube" ? "16:9" : "9:16";
  const fileNumRaw = ep.file_number ?? ep.episode_number ?? sj.file_number ?? sj.episode_number;
  const fileNumber = Number.isInteger(Number(fileNumRaw)) && Number(fileNumRaw) > 0 ? Number(fileNumRaw) : null;
  const rawPrompt =
    typeof ep.user_prompt === "string" && !/^(autopilot|auto)$/i.test(ep.user_prompt.trim())
      ? ep.user_prompt.trim()
      : null;

  const title =
    pickNonEmpty(ep.title, sj.title, ep.publish_kit?.title, sj.publish_kit?.title, rawPrompt, ep.slug) ||
    "حلقة أثر";
  const description =
    pickNonEmpty(
      ep.description,
      ep.caption,
      ep.youtube_description,
      ep.publish_kit?.caption,
      sj.description,
      sj.publish_kit?.caption,
      sj.postKit?.caption,
      sj.hook_3s,
    ) || "";
  const videoUrl = pickNonEmpty(ep.video_url, ep.render_url, ep.mp4_url, sj.video_url);
  const coverUrl =
    normalizeImageUrl(ep.cover_url) ||
    normalizeImageUrl(ep.thumbnail_url) ||
    normalizeImageUrl(ep.cover_a_url) ||
    normalizeImageUrl(ep.cover_b_url) ||
    normalizeImageUrl(sj.thumbnail_url) ||
    normalizeImageUrl(sj.covers?.coverAUrl) ||
    normalizeImageUrl(sj.covers?.coverBUrl) ||
    normalizeImageUrl(ep.contact_sheet_url) ||
    null;

  return {
    ...ep,
    id: ep.id,
    slug: ep.slug,
    file_number: fileNumber,
    episode_number: fileNumber,
    platform,
    blueprint_id: blueprintId,
    aspect_ratio: aspectRatio,
    title,
    description,
    caption: pickNonEmpty(ep.caption, description) || "",
    video_url: videoUrl,
    cover_url: coverUrl,
    thumbnail_url: coverUrl,
  };
}

export function mapGitHubStepToArabic(rawStepName, jobName = "") {
  const name = String(rawStepName || "").trim();
  const job = String(jobName || "").trim();
  if (!name) return "";
  if (/^Set up job$/i.test(name) || /Checkout/i.test(name)) {
    return "تجهيز بيئة التشغيل في السحابة";
  }
  if (/Setup Python/i.test(name) || /Setup Node/i.test(name) || /^Cache\b/i.test(name) || /Install dependencies/i.test(name)) {
    return /Node/i.test(name) || /Install dependencies/i.test(name)
      ? "تجهيز أدوات الرندر السحابية"
      : "تهيئة محرك التحرير والتدقيق";
  }
  if (/Install Python/i.test(name) || /Setup Python environment/i.test(name)) {
    return /render/i.test(job) ? "تجهيز محرك الصوت والتدقيق" : "تهيئة محرك التحرير والتدقيق";
  }
  if (/Generate script/i.test(name)) {
    return "تشغيل العقل التحريري وصياغة السكربت";
  }
  if (/Resolve target episode/i.test(name)) {
    return "جلب بيانات الحلقة والتحضير للرندر";
  }
  if (/Ensure Remotion headless browser/i.test(name)) {
    return "تجهيز متصفح الرندر البصري";
  }
  if (/Ensure 12-sound SFX/i.test(name)) {
    return "تجهيز المؤثرات الصوتية والخلفية";
  }
  if (/Generate voiceover and timings/i.test(name)) {
    return "توليد التعليق الصوتي وضبط التوقيت";
  }
  if (/Fetch real book covers/i.test(name) || /Generate missing fallback/i.test(name) || /Verify all media/i.test(name)) {
    return "جلب وتصفية الأصول البصرية والأغلفة";
  }
  if (/Render final MP4/i.test(name)) {
    return "الرندر السحابي للفيديو والأغلفة";
  }
  if (/Optimize MP4/i.test(name) || /Verify output/i.test(name)) {
    return "ضغط الفيديو وفحص الجودة النهائية";
  }
  if (/Publish MP4/i.test(name) || /Upload A\/B covers/i.test(name) || /Upload video/i.test(name)) {
    return "رفع الفيديو والأغلفة إلى أرشيف أثر";
  }
  return "";
}

function pushUniqueStep(steps, label) {
  const clean = String(label || "").trim();
  if (!clean) return;
  if (steps[steps.length - 1] !== clean && !steps.includes(clean)) {
    steps.push(clean);
  }
}

export function mergeTelemetryAndGitHubSteps({ run, jobs, episode }) {
  const steps = [];
  const sj = episode?.script_json && typeof episode.script_json === "object" ? episode.script_json : {};
  const telemetry =
    (episode?.pipeline_telemetry && typeof episode.pipeline_telemetry === "object"
      ? episode.pipeline_telemetry
      : null) ||
    (sj.pipeline_telemetry && typeof sj.pipeline_telemetry === "object" ? sj.pipeline_telemetry : null);
  const telemetryEvents = Array.isArray(telemetry?.events) ? telemetry.events : [];

  const jobList = Array.isArray(jobs) ? jobs : [];
  const genJobs = jobList.filter((j) => /generate|script/i.test(String(j?.name || "")));
  const otherJobs = jobList.filter((j) => !/generate|script/i.test(String(j?.name || "")));

  // 1. Add initial script-generation job setup steps that actually started
  let hasGenerateScriptStarted = false;
  for (const job of genJobs) {
    for (const s of job.steps || []) {
      const st = String(s?.status || "").toLowerCase();
      if (st !== "in_progress" && st !== "completed") continue;
      if (String(s?.conclusion || "").toLowerCase() === "skipped") continue;
      const mapped = mapGitHubStepToArabic(s.name, job.name);
      if (mapped === "تشغيل العقل التحريري وصياغة السكربت") {
        hasGenerateScriptStarted = true;
        if (telemetryEvents.length > 0) continue; // Prefer fine-grained backend telemetry sub-steps!
      }
      pushUniqueStep(steps, mapped);
    }
  }

  // 2. Add real Supabase telemetry sub-steps (ordered chronologically)
  for (const ev of telemetryEvents) {
    const st = String(ev?.status || "").toLowerCase();
    if (st !== "running" && st !== "done" && st !== "failed") continue;
    const label = String(ev?.label_ar || "").trim();
    if (label) {
      pushUniqueStep(steps, label);
    }
  }

  // Fallback if script step started in GitHub before telemetry flushed first row
  if (hasGenerateScriptStarted && telemetryEvents.length === 0) {
    pushUniqueStep(steps, "تشغيل العقل التحريري وصياغة السكربت");
  }

  // 3. Add render job steps that actually started or completed
  for (const job of otherJobs) {
    for (const s of job.steps || []) {
      const st = String(s?.status || "").toLowerCase();
      if (st !== "in_progress" && st !== "completed") continue;
      if (String(s?.conclusion || "").toLowerCase() === "skipped") continue;
      if (/Mark episode failed|Complete job|Post /i.test(String(s?.name || ""))) continue;
      const mapped = mapGitHubStepToArabic(s.name, job.name);
      pushUniqueStep(steps, mapped);
    }
  }

  if (steps.length === 0 && run && ACTIVE_GH_STATUSES.has(String(run.status || "").toLowerCase())) {
    pushUniqueStep(steps, "في انتظار بدء التنفيذ على خادم الإنتاج...");
  }

  return steps;
}

async function fetchGithubRunAndJobs({ gh, runIdParam, dispatchedAtMs, fetchImpl, extraSecrets }) {
  if (!gh?.configured) {
    return { run: null, jobs: [], error: null };
  }
  const ghHeaders = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${gh.token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "Athar-Pipeline-Progress/1.0",
  };
  const baseRepoUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions`;

  let targetRun = null;
  if (runIdParam && /^\d+$/.test(String(runIdParam).trim())) {
    const runRes = await fetchImpl(`${baseRepoUrl}/runs/${encodeURIComponent(String(runIdParam).trim())}`, {
      method: "GET",
      headers: ghHeaders,
    });
    if (runRes.ok) {
      targetRun = await runRes.json();
    }
  } else {
    const listRes = await fetchImpl(`${baseRepoUrl}/runs?per_page=8`, {
      method: "GET",
      headers: ghHeaders,
    });
    if (!listRes.ok) {
      return {
        run: null,
        jobs: [],
        error: scrubSecretText(`GitHub Actions HTTP ${listRes.status}`, extraSecrets),
      };
    }
    const listJson = await listRes.json();
    const runs = Array.isArray(listJson?.workflow_runs) ? listJson.workflow_runs : [];
    if (dispatchedAtMs !== null) {
      const minCreated = dispatchedAtMs - 20_000;
      const candidates = runs.filter((r) => {
        const cMs = parseValidIsoMs(r?.created_at);
        return cMs !== null && cMs >= minCreated;
      });
      targetRun =
        candidates.find((r) => ACTIVE_GH_STATUSES.has(String(r?.status || "").toLowerCase())) ||
        candidates[candidates.length - 1] ||
        candidates[0] ||
        null;
    } else {
      targetRun = runs.find((r) => ACTIVE_GH_STATUSES.has(String(r?.status || "").toLowerCase())) || null;
    }
  }

  if (!targetRun || !targetRun.id) {
    return { run: null, jobs: [], error: null };
  }

  let jobs = [];
  try {
    const jobsRes = await fetchImpl(`${baseRepoUrl}/runs/${encodeURIComponent(String(targetRun.id))}/jobs?per_page=10`, {
      method: "GET",
      headers: ghHeaders,
    });
    if (jobsRes && jobsRes.ok) {
      const jobsJson = await jobsRes.json();
      if (Array.isArray(jobsJson?.jobs)) {
        jobs = jobsJson.jobs;
      }
    }
  } catch {
    // non-fatal; return run summary anyway
  }

  return { run: targetRun, jobs, error: null };
}

async function clearStuckStudioRuns(request, env, body, fetchImpl) {
  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request, body);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);
  const writeKey = supa.serviceRoleKey || supa.anonKey || "";

  let clearedEpisodesCount = 0;
  let episodeStatusUsed = "cancelled";
  let supabaseCleared = false;

  if (supa.url && writeKey) {
    const statusFilter = `status=in.(${STUCK_EPISODE_STATUSES.join(",")})`;
    const clearNote = "تم إيقاف التشغيل العالق وتصفير الحالة من غرفة القرار.";
    let patchRes = await supabaseRestRequest(supa, `episodes?${statusFilter}`, {
      method: "PATCH",
      apiKey: writeKey,
      headers: { Prefer: "return=representation" },
      body: { status: "cancelled", error_log: clearNote },
      fetchImpl,
      extraSecrets: secrets,
    });

    if (!patchRes.ok) {
      episodeStatusUsed = "failed";
      patchRes = await supabaseRestRequest(supa, `episodes?${statusFilter}`, {
        method: "PATCH",
        apiKey: writeKey,
        headers: { Prefer: "return=representation" },
        body: { status: "failed", error_log: clearNote },
        fetchImpl,
        extraSecrets: secrets,
      });
    }

    if (patchRes.ok) {
      supabaseCleared = true;
      clearedEpisodesCount = Array.isArray(patchRes.data) ? patchRes.data.length : 0;
    }
  }

  let cancelledGithubRuns = 0;
  if (gh?.configured) {
    const ghHeaders = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${gh.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Athar-Pipeline-Progress/1.0",
    };
    const baseRepoUrl = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions`;
    try {
      const listRes = await fetchImpl(`${baseRepoUrl}/runs?per_page=20`, {
        method: "GET",
        headers: ghHeaders,
      });
      if (listRes && listRes.ok) {
        const listJson = await listRes.json();
        const runs = Array.isArray(listJson?.workflow_runs) ? listJson.workflow_runs : [];
        const activeRuns = runs.filter((r) =>
          ACTIVE_GH_STATUSES.has(String(r?.status || "").toLowerCase()),
        );
        await Promise.allSettled(
          activeRuns.map(async (r) => {
            if (!r?.id) return;
            const cancelRes = await fetchImpl(
              `${baseRepoUrl}/runs/${encodeURIComponent(String(r.id))}/cancel`,
              { method: "POST", headers: ghHeaders },
            );
            if (cancelRes && (cancelRes.ok || cancelRes.status === 202)) {
              cancelledGithubRuns += 1;
            }
          }),
        );
      }
    } catch {
      // Best-effort non-blocking GitHub cancellation
    }
  }

  return jsonResponse(
    {
      ok: true,
      active: false,
      status: "idle",
      cleared: true,
      supabase_cleared: supabaseCleared,
      episode_status_used: episodeStatusUsed,
      cleared_episodes_count: clearedEpisodesCount,
      cancelled_github_runs: cancelledGithubRuns,
    },
    200,
  );
}

export async function handlePipelineProgressRequest(request, env, fetchImpl = fetch) {
  if (request.method === "POST") {
    let body = {};
    try {
      const rawText = await request.text();
      if (rawText && rawText.trim()) {
        body = JSON.parse(rawText);
      }
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }

    const action = String(body?.action || "").trim().toLowerCase();
    if (action !== "clear_stuck") {
      return jsonResponse({ ok: false, error: "Unsupported action. Use clear_stuck." }, 400);
    }
    return await clearStuckStudioRuns(request, env, body, fetchImpl);
  }

  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET or POST." }, 405, {
      Allow: "GET, POST",
    });
  }

  const url = new URL(request.url);
  const runIdQuery = String(url.searchParams.get("run_id") || "").trim();
  const episodeIdQuery = String(url.searchParams.get("episode_id") || "").trim();
  const dispatchedAtParam = url.searchParams.get("dispatched_at");
  const dispatchedAtMs = parseValidIsoMs(dispatchedAtParam);
  const nowMs = Date.now();

  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);
  const readKey = resolveSupabaseReadKey(supa);

  // 1. Query Supabase for the specific episode ONLY (or strictly created >= dispatched_at - 15s)
  let rawEpisode = null;
  if (supa.url && readKey) {
    if (episodeIdQuery && UUID_RE.test(episodeIdQuery)) {
      const epRes = await supabaseRestRequest(
        supa,
        `episodes?select=*&id=eq.${encodeURIComponent(episodeIdQuery)}&limit=1`,
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      );
      if (epRes.ok && Array.isArray(epRes.data) && epRes.data[0]) {
        rawEpisode = epRes.data[0];
      }
    } else if (dispatchedAtMs !== null) {
      const thresholdIso = new Date(dispatchedAtMs - 15_000).toISOString();
      const epRes = await supabaseRestRequest(
        supa,
        `episodes?select=*&created_at=gte.${encodeURIComponent(thresholdIso)}&order=created_at.desc&limit=1`,
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      );
      if (epRes.ok && Array.isArray(epRes.data) && epRes.data[0]) {
        rawEpisode = epRes.data[0];
      }
    }
  }

  const resolvedRunId =
    (runIdQuery && /^\d+$/.test(runIdQuery) ? runIdQuery : "") ||
    (rawEpisode?.github_run_id ? String(rawEpisode.github_run_id) : "") ||
    (rawEpisode?.script_json?.github_run_id ? String(rawEpisode.script_json.github_run_id) : "");

  const effectiveDispatchedAtMs =
    dispatchedAtMs ??
    (episodeIdQuery && rawEpisode?.created_at ? parseValidIsoMs(rawEpisode.created_at) : null);

  // 2. Query GitHub Actions run + jobs/steps
  const ghState = await fetchGithubRunAndJobs({
    gh,
    runIdParam: resolvedRunId,
    dispatchedAtMs: effectiveDispatchedAtMs,
    fetchImpl,
    extraSecrets: secrets,
  });

  const run = ghState.run;
  const jobs = ghState.jobs;
  const normalizedEp = normalizeEpisodeSummary(rawEpisode);
  const epStatus = String(rawEpisode?.status || "").trim().toLowerCase();
  const hasVideo = Boolean(normalizedEp?.video_url);

  // If nothing tracked exists yet (neither active run nor matched episode), return honest idle
  if (!run && !normalizedEp) {
    return jsonResponse(
      {
        ok: true,
        active: false,
        status: "idle",
        steps: [],
        current_label: "",
        started_at: null,
        elapsed_seconds: 0,
        run_id: null,
        episode: null,
        error_message: null,
      },
      200,
    );
  }

  const ghStatus = String(run?.status || "").trim().toLowerCase();
  const ghConclusion = String(run?.conclusion || "").trim().toLowerCase();

  let status = "queued";
  if (CANCELLED_EP_STATUSES.has(epStatus) || ghConclusion === "cancelled") {
    status = "idle";
  } else if (epStatus === "failed" || (ghStatus === "completed" && ghConclusion && ghConclusion !== "success")) {
    status = "failed";
  } else if ((COMPLETED_EP_STATUSES.has(epStatus) || hasVideo) && (!run || ghStatus === "completed")) {
    status = "completed";
  } else if (ghStatus === "completed" && ghConclusion === "success" && (!normalizedEp || hasVideo || epStatus === "script_ready")) {
    status = "completed";
  } else if (
    ghStatus === "in_progress" ||
    jobs.some((j) => String(j?.status || "").toLowerCase() === "in_progress") ||
    ACTIVE_EP_STATUSES.has(epStatus) ||
    (normalizedEp?.script_json?.pipeline_telemetry?.events?.length || 0) > 0
  ) {
    status = "in_progress";
  } else {
    status = "queued";
  }

  // Strictly compute non-stale started_at & clamped elapsed_seconds for THIS run ONLY
  const candidateStartMsList = [
    parseValidIsoMs(run?.run_started_at),
    parseValidIsoMs(run?.created_at),
    parseValidIsoMs(rawEpisode?.script_json?.pipeline_telemetry?.started_at),
    parseValidIsoMs(rawEpisode?.created_at),
    dispatchedAtMs,
  ].filter((ms) => ms !== null);

  let startedAtMs = dispatchedAtMs !== null ? dispatchedAtMs : nowMs;
  if (candidateStartMsList.length > 0) {
    const picked = candidateStartMsList[0];
    if (dispatchedAtMs !== null && picked < dispatchedAtMs - 60_000) {
      startedAtMs = dispatchedAtMs;
    } else {
      startedAtMs = picked;
    }
  }
  if (startedAtMs > nowMs) {
    startedAtMs = nowMs;
  }

  const isGhRunLive = Boolean(run && ACTIVE_GH_STATUSES.has(ghStatus));
  const ghRunStartMs = parseValidIsoMs(run?.run_started_at) ?? parseValidIsoMs(run?.created_at);
  const epStartMs = parseValidIsoMs(rawEpisode?.created_at);
  const isOlderThan30Min =
    (ghRunStartMs !== null && nowMs - ghRunStartMs > MAX_STALE_RUN_AGE_MS) ||
    (epStartMs !== null && nowMs - epStartMs > MAX_STALE_RUN_AGE_MS) ||
    nowMs - startedAtMs > MAX_STALE_RUN_AGE_MS;

  let active = status === "queued" || status === "in_progress";
  if (active && (!isGhRunLive || isOlderThan30Min)) {
    // Never report active: true for orphan/stale records (>30m or without live GitHub run)
    active = false;
    status = "idle";
  }

  const steps = status === "idle" ? [] : mergeTelemetryAndGitHubSteps({ run, jobs, episode: normalizedEp });

  // Determine exact current_label
  let currentLabel = steps[steps.length - 1] || "";
  if (status === "idle") {
    currentLabel = "";
  } else if (status === "completed") {
    currentLabel = "اكتمل إنتاج الفيديو بنجاح";
  } else if (status === "failed") {
    currentLabel = "توقّف الإنتاج السحابي";
  } else if (!currentLabel) {
    currentLabel = "جاري إطلاق محرك أثر السحابي...";
  }

  const runUpdatedMs = parseValidIsoMs(run?.updated_at);
  const completedEndMs =
    !active && runUpdatedMs !== null && runUpdatedMs >= startedAtMs
      ? runUpdatedMs
      : nowMs;
  const rawElapsedSec = Math.max(0, (completedEndMs - startedAtMs) / 1000);
  const elapsedSeconds = Number(Math.min(MAX_REASONABLE_ELAPSED_SEC, rawElapsedSec).toFixed(1));

  let errorMessage = null;
  if (status === "failed") {
    errorMessage =
      pickNonEmpty(
        rawEpisode?.error_log,
        ghConclusion && ghConclusion !== "success" ? `انتهى تشغيل GitHub Actions بالحالة: ${ghConclusion}` : null,
      ) || "حدث خطأ أثناء تنفيذ خط الإنتاج السحابي.";
  }

  return jsonResponse(
    {
      ok: true,
      active,
      status,
      steps,
      current_label: currentLabel,
      started_at: new Date(startedAtMs).toISOString(),
      elapsed_seconds: elapsedSeconds,
      run_id: run?.id || (resolvedRunId ? Number(resolvedRunId) : null),
      episode: status === "completed" || hasVideo ? normalizedEp : null,
      episode_id: normalizedEp?.id || episodeIdQuery || null,
      error_message: errorMessage,
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handlePipelineProgressRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Pipeline progress endpoint error");
  }
}
