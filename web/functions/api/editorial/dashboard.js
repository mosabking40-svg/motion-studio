import {
  jsonResponse,
  loadStudioFlagsFromSupabase,
  resolveGithubEffective,
  resolveSupabaseReadKey,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  scrubSecretText,
  supabaseRestRequest,
} from "../../../_shared/editorial-helpers.js";

const EPISODE_COLUMNS = [
  "id",
  "slug",
  "platform",
  "theme",
  "target_duration_sec",
  "production_mode",
  "seamless_loop",
  "tone_intensity",
  "file_number",
  "user_prompt",
  "status",
  "title",
  "caption",
  "pinned_comment",
  "cover_headline",
  "publish_kit",
  "episode_dna",
  "timeline_map",
  "forensic_diagnosis",
  "performance_tier",
  "composite_score",
  "jury_decision",
  "auto_generated",
  "script_json",
  "video_url",
  "cover_url",
  "cover_a_url",
  "cover_b_url",
  "contact_sheet_url",
  "actual_duration_sec",
  "error_log",
  "created_at",
].join(",");

const CORE_EPISODE_COLUMNS = [
  "id",
  "slug",
  "platform",
  "target_duration_sec",
  "user_prompt",
  "status",
  "title",
  "caption",
  "pinned_comment",
  "cover_headline",
  "script_json",
  "video_url",
  "cover_url",
  "cover_a_url",
  "cover_b_url",
  "actual_duration_sec",
  "error_log",
  "created_at",
].join(",");

const CRITIC_COLUMNS = [
  "id",
  "episode_number",
  "pitch_id",
  "blueprint",
  "overall_passed",
  "retries_used",
  "script_critic_report",
  "code_guard_report",
  "visual_critic_report",
  "applied_repairs",
  "contact_sheet_url",
  "vision_fallback_used",
  "created_at",
].join(",");

function deriveTierStatus(reportBlock) {
  if (!reportBlock || typeof reportBlock !== "object" || Object.keys(reportBlock).length === 0) {
    return "unknown";
  }
  if (reportBlock.skipped === true) return "skipped";
  if (reportBlock.passed === true || reportBlock.status === "passed") return "passed";
  if (reportBlock.passed === false || reportBlock.status === "failed") return "failed";
  return "unknown";
}

function resolveEpisodeFileNum(ep) {
  const raw =
    ep?.file_number ??
    ep?.episode_number ??
    ep?.script_json?.file_number ??
    ep?.script_json?.episode_number ??
    ep?.episode_dna?.file_number;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function resolveEpisodeBlueprintId(ep) {
  const explicit = String(ep?.blueprint_id || ep?.script_json?.blueprint_id || "").trim();
  if (explicit) return explicit;
  return String(ep?.platform || "").trim().toLowerCase() === "youtube"
    ? "athar_youtube_ar"
    : "athar_tiktok_ar";
}

function resolveEpisodePitchId(ep) {
  const raw = ep?.script_json?.pitch_id ?? ep?.pitch_id ?? null;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function fetchGithubQueueSnapshot(gh, fetchImpl, extraSecrets) {
  if (!gh.configured) {
    return {
      configured: false,
      reachable: false,
      active_runs_count: 0,
      runs: [],
      error: null,
    };
  }

  const endpoint = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/runs?per_page=10`;
  try {
    const res = await fetchImpl(endpoint, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${gh.token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Athar-Editorial-Dashboard/1.0",
      },
    });
    if (!res.ok) {
      return {
        configured: true,
        reachable: false,
        active_runs_count: 0,
        runs: [],
        error: scrubSecretText(`GitHub Actions HTTP ${res.status}`, extraSecrets),
      };
    }
    const data = await res.json();
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    const activeRuns = runs.filter((r) =>
      r.status === "in_progress" || r.status === "queued" || r.status === "waiting",
    );
    return {
      configured: true,
      reachable: true,
      active_runs_count: activeRuns.length,
      runs: activeRuns.slice(0, 5).map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        conclusion: r.conclusion || null,
        html_url: r.html_url || null,
        created_at: r.created_at || null,
      })),
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      active_runs_count: 0,
      runs: [],
      error: scrubSecretText(err instanceof Error ? err.message : String(err), extraSecrets),
    };
  }
}

export async function handleDashboardRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET." }, 405, {
      Allow: "GET",
    });
  }

  const supa = resolveSupabaseServiceEnv(env);
  const gh = resolveGithubEffective(env, request);
  const secrets = [supa.serviceRoleKey, supa.anonKey, gh.token].filter(Boolean);
  const readKey = resolveSupabaseReadKey(supa);

  if (!supa.url || !readKey) {
    return jsonResponse(
      {
        ok: false,
        error: "إعدادات Supabase على الخادم غير مكتملة (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).",
      },
      503,
    );
  }

  const [pendingRes, recentPitchesRes, reportsRes, episodesRes, studioState, ghQueue] =
    await Promise.all([
      supabaseRestRequest(
        supa,
        "editorial_pitches?select=*&status=eq.pending_approval&order=created_at.desc&limit=1",
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      ),
      supabaseRestRequest(
        supa,
        "editorial_pitches?select=id,status,court_score,blueprint,pillar_tag,created_at&order=created_at.desc&limit=15",
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      ),
      supabaseRestRequest(
        supa,
        `critic_council_reports?select=${CRITIC_COLUMNS}&order=created_at.desc&limit=100`,
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      ),
      supabaseRestRequest(
        supa,
        `episodes?select=${EPISODE_COLUMNS}&order=created_at.desc&limit=80`,
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      ),
      loadStudioFlagsFromSupabase(supa, fetchImpl, secrets),
      fetchGithubQueueSnapshot(gh, fetchImpl, secrets),
    ]);

  let resolvedEpisodesRes = episodesRes;
  if (!resolvedEpisodesRes.ok) {
    const fallbackEpRes = await supabaseRestRequest(
      supa,
      `episodes?select=${CORE_EPISODE_COLUMNS}&order=created_at.desc&limit=80`,
      { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
    );
    if (fallbackEpRes.ok) {
      resolvedEpisodesRes = fallbackEpRes;
    }
  }

  if (!pendingRes.ok && !resolvedEpisodesRes.ok) {
    return jsonResponse(
      {
        ok: false,
        error: pendingRes.error || resolvedEpisodesRes.error || "Failed to load editorial dashboard.",
      },
      502,
    );
  }

  const pendingPitches = Array.isArray(pendingRes.data) ? pendingRes.data : [];
  const recentPitches = Array.isArray(recentPitchesRes.data) ? recentPitchesRes.data : [];
  const reports = Array.isArray(reportsRes.data) ? reportsRes.data : [];
  const rawEpisodes = Array.isArray(resolvedEpisodesRes.data) ? resolvedEpisodesRes.data : [];

  // Index critic_council_reports by episode_number and pitch_id for lossless merge
  const reportByEpisodeNum = new Map();
  const reportByPitchId = new Map();
  for (const r of reports) {
    const epNum = Number(r?.episode_number);
    if (Number.isInteger(epNum) && epNum > 0 && !reportByEpisodeNum.has(epNum)) {
      reportByEpisodeNum.set(epNum, r);
    }
    if (typeof r?.pitch_id === "string" && r.pitch_id && !reportByPitchId.has(r.pitch_id)) {
      reportByPitchId.set(r.pitch_id, r);
    }
  }

  const enrichedEpisodes = rawEpisodes.map((ep) => {
    const fileNum = resolveEpisodeFileNum(ep);
    const blueprintId = resolveEpisodeBlueprintId(ep);
    const normalizedPlatform =
      blueprintId === "athar_youtube_ar" || String(ep?.platform || "").toLowerCase() === "youtube"
        ? "youtube"
        : "tiktok";
    const pitchId = resolveEpisodePitchId(ep);
    const linkedReport =
      (pitchId ? reportByPitchId.get(pitchId) : null) ||
      (fileNum ? reportByEpisodeNum.get(fileNum) : null) ||
      null;
    const contactSheetUrl =
      ep.contact_sheet_url ||
      ep.script_json?.contact_sheet_url ||
      linkedReport?.contact_sheet_url ||
      null;

    return {
      ...ep,
      platform: normalizedPlatform,
      blueprint_id: blueprintId,
      file_number: fileNum,
      episode_number: fileNum,
      contact_sheet_url: contactSheetUrl,
      critic_report: linkedReport,
    };
  });

  // Compute genuine Critic Council telemetry
  const totalReports = reports.length;
  const firstPassCount = reports.filter(
    (r) => r?.overall_passed === true && Number(r?.retries_used || 0) === 0,
  ).length;
  const firstPassRatePct =
    totalReports > 0 ? Math.round((firstPassCount / totalReports) * 100) : null;
  const latestReport = reports[0] || null;
  const councilTriad = {
    script_critic: deriveTierStatus(latestReport?.script_critic_report),
    code_guard: deriveTierStatus(latestReport?.code_guard_report),
    visual_critic: deriveTierStatus(latestReport?.visual_critic_report),
  };

  // Compute archive totals & next sequential number preview
  const completedEpisodes = enrichedEpisodes.filter((ep) => ep.status === "completed");
  const maxFileNumber = enrichedEpisodes.reduce((maxVal, ep) => {
    const n = ep.file_number || 0;
    return n > maxVal ? n : maxVal;
  }, 0);

  // Active jobs & Editorial Brain state
  const activeDbJobs = enrichedEpisodes.filter(
    (ep) => ep.status === "drafting" || ep.status === "rendering",
  );
  const activeJobsCount = Math.max(activeDbJobs.length, ghQueue.active_runs_count);
  const isHuntThinking =
    ghQueue.active_runs_count > 0 ||
    activeDbJobs.some((ep) => ep.auto_generated === true && ep.status === "drafting");

  const pitchActivitySeries = recentPitches
    .slice(0, 7)
    .reverse()
    .map((p) => Math.max(1, Math.round(Number(p?.court_score || 5) / 2)));

  return jsonResponse(
    {
      ok: true,
      pending_pitch: pendingPitches[0] || null,
      telemetry: {
        editorial_brain: {
          status: isHuntThinking ? "THINKING" : "READY",
          pending_count: pendingPitches.length,
          recent_scores: pitchActivitySeries.length > 0 ? pitchActivitySeries : [2, 3, 4, 3, 5, 4, 4],
        },
        critic_council: {
          first_pass_rate_pct: firstPassRatePct,
          total_reports: totalReports,
          first_pass_count: firstPassCount,
          triad: councilTriad,
          latest_report_at: latestReport?.created_at || null,
        },
        production_queue: {
          state: activeJobsCount > 0 ? "LIVE" : "IDLE",
          active_count: activeJobsCount,
          github_runs_active: ghQueue.active_runs_count,
          db_jobs_active: activeDbJobs.length,
          runs: ghQueue.runs,
        },
        archive: {
          completed_count: completedEpisodes.length,
          total_episodes: enrichedEpisodes.length,
          next_episode_number_preview: maxFileNumber + 1,
        },
      },
      episodes: enrichedEpisodes,
      critic_reports: reports,
      pipeline_flags: studioState.flags,
      channel_handle: studioState.channel_handle,
      warnings: [
        ...(pendingRes.ok ? [] : [pendingRes.error]),
        ...(reportsRes.ok ? [] : [reportsRes.error]),
        ...(episodesRes.ok ? [] : [episodesRes.error]),
        ...(ghQueue.error ? [ghQueue.error] : []),
      ].filter(Boolean),
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handleDashboardRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial dashboard error");
  }
}
