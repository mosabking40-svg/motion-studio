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

const COMPLETED_EPISODE_STATUSES = new Set([
  "completed",
  "ready",
  "done",
  "rendered",
  "published",
]);

const MAX_STALE_RUN_AGE_MS = 30 * 60 * 1000;

function isTimestampRecent(rawIso, nowMs = Date.now()) {
  if (!rawIso) return false;
  const ms = Date.parse(String(rawIso));
  return Number.isFinite(ms) && nowMs - ms <= MAX_STALE_RUN_AGE_MS;
}

const RENDERING_EPISODE_STATUSES = new Set([
  "rendering",
  "in_progress",
  "queued",
  "processing",
]);

function pickNonEmptyString(...candidates) {
  for (const cand of candidates) {
    if (typeof cand === "string") {
      const trimmed = cand.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function normalizeDisplayImageUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/avatar[-_ ]?placeholder|default[-_ ]?user|fallback[-_ ]?motif|procedural[-_ ]?svg/i.test(trimmed)) {
    return null;
  }
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith("public/")) {
    return `/${trimmed.slice("public/".length)}`;
  }
  return null;
}

function pickFirstValidImageUrl(...candidates) {
  for (const cand of candidates) {
    const valid = normalizeDisplayImageUrl(cand);
    if (valid) return valid;
  }
  return null;
}

function extractThumbnailFromStoryboard(storyboard, scriptJson) {
  const scenes = Array.isArray(storyboard)
    ? storyboard
    : Array.isArray(storyboard?.scenes)
      ? storyboard.scenes
      : Array.isArray(scriptJson?.scenes)
        ? scriptJson.scenes
        : [];

  for (const sc of scenes) {
    if (!sc || typeof sc !== "object") continue;
    const assetUrls = Array.isArray(sc.assets)
      ? sc.assets.flatMap((a) => (a && typeof a === "object" ? [a.url, a.source_url, a.localPath] : []))
      : [];
    const found = pickFirstValidImageUrl(
      sc.customMediaDataUrl,
      sc.selectedMediaUrl,
      sc.mediaUrl,
      sc.imageUrl,
      sc.photoUrl,
      sc.backgroundImage,
      sc.visual_payload?.mediaUrl,
      sc.mediaPath,
      sc.bookCoverPath,
      sc.localPath,
      ...assetUrls,
    );
    if (found) return found;
  }
  return null;
}

function generateDescriptionFromMetadata(ep) {
  const sj = ep?.script_json && typeof ep.script_json === "object" ? ep.script_json : {};
  const scenes = Array.isArray(ep?.storyboard)
    ? ep.storyboard
    : Array.isArray(ep?.storyboard?.scenes)
      ? ep.storyboard.scenes
      : Array.isArray(sj.scenes)
        ? sj.scenes
        : [];
  const snippets = [];
  for (const sc of scenes.slice(0, 2)) {
    if (!sc || typeof sc !== "object") continue;
    const txt = pickNonEmptyString(sc.displayText, sc.narration, sc.narration_text, sc.spokenText);
    if (txt) snippets.push(txt);
  }
  const hookLine = pickNonEmptyString(sj.hook_3s, sj.subtitle, snippets.join(" "));
  const bookTitle = pickNonEmptyString(sj.book_title_ar, sj.episode_dna?.book_title_ar);
  const rawPrompt = pickNonEmptyString(ep?.topic, ep?.user_prompt);
  const promptLine = rawPrompt && !/^(autopilot|auto)$/i.test(rawPrompt) ? rawPrompt : null;
  const body = hookLine || promptLine;
  if (!body) return null;

  const tags = Array.isArray(sj.postKit?.hashtags) && sj.postKit.hashtags.length > 0
    ? sj.postKit.hashtags.slice(0, 5).join(" ")
    : "#أثر";
  const bookSuffix = bookTitle && !body.includes(bookTitle) ? `\nمن كتاب: ${bookTitle}` : "";
  return `${body}${bookSuffix}\n\n${tags}`.trim();
}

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
    const nowMs = Date.now();
    const activeRuns = runs.filter((r) => {
      const st = String(r?.status || "").toLowerCase();
      if (st !== "in_progress" && st !== "queued" && st !== "waiting") return false;
      return isTimestampRecent(r?.run_started_at || r?.created_at, nowMs);
    });
    const formatRunSummary = (r, jobsPayload = null) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      conclusion: r.conclusion || null,
      html_url: r.html_url || null,
      created_at: r.created_at || null,
      updated_at: r.updated_at || null,
      ...(Array.isArray(jobsPayload) ? { jobs: jobsPayload } : {}),
    });

    let activeRunJobs = null;
    if (activeRuns[0]?.id) {
      try {
        const jobsEndpoint = `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/actions/runs/${encodeURIComponent(String(activeRuns[0].id))}/jobs?per_page=10`;
        const jobsRes = await fetchImpl(jobsEndpoint, {
          method: "GET",
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${gh.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Athar-Editorial-Dashboard/1.0",
          },
        });
        if (jobsRes && jobsRes.ok) {
          const jobsJson = await jobsRes.json();
          if (Array.isArray(jobsJson?.jobs)) {
            activeRunJobs = jobsJson.jobs.slice(0, 6).map((j) => ({
              name: String(j.name || ""),
              status: String(j.status || ""),
              conclusion: j.conclusion || null,
              steps: Array.isArray(j.steps)
                ? j.steps.slice(0, 30).map((s) => ({
                    name: String(s.name || ""),
                    status: String(s.status || ""),
                    conclusion: s.conclusion || null,
                    number: typeof s.number === "number" ? s.number : undefined,
                  }))
                : [],
            }));
          }
        }
      } catch {
        // Non-blocking enrichment: workflow run summary still succeeds cleanly
      }
    }

    return {
      configured: true,
      reachable: true,
      active_runs_count: activeRuns.length,
      runs: activeRuns.slice(0, 5).map((r, idx) =>
        formatRunSummary(r, idx === 0 ? activeRunJobs : null),
      ),
      latest_runs: runs.slice(0, 5).map((r) => formatRunSummary(r)),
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
        "episodes?select=*&order=created_at.desc&limit=200",
        { method: "GET", apiKey: readKey, fetchImpl, extraSecrets: secrets },
      ),
      loadStudioFlagsFromSupabase(supa, fetchImpl, secrets),
      fetchGithubQueueSnapshot(gh, fetchImpl, secrets),
    ]);

  let resolvedEpisodesRes = episodesRes;
  if (!resolvedEpisodesRes.ok) {
    const fallbackEpRes = await supabaseRestRequest(
      supa,
      `episodes?select=${CORE_EPISODE_COLUMNS}&order=created_at.desc&limit=200`,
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
    const sj = ep?.script_json && typeof ep.script_json === "object" ? ep.script_json : null;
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
      pickFirstValidImageUrl(
        ep?.contact_sheet_url,
        sj?.contact_sheet_url,
        linkedReport?.contact_sheet_url,
      ) || null;

    const rawPromptClean =
      typeof ep?.user_prompt === "string" && !/^(autopilot|auto)$/i.test(ep.user_prompt.trim())
        ? ep.user_prompt.trim()
        : null;
    const normalizedTitle = pickNonEmptyString(
      ep?.title,
      sj?.title,
      ep?.publish_kit?.title,
      sj?.publish_kit?.title,
      ep?.topic,
      rawPromptClean,
      ep?.slug,
    );
    const normalizedDescription = pickNonEmptyString(
      ep?.description,
      ep?.caption,
      ep?.youtube_description,
      ep?.summary,
      ep?.hook,
      ep?.publish_kit?.caption,
      sj?.description,
      sj?.publish_kit?.caption,
      sj?.postKit?.caption,
      sj?.hook_3s,
      sj?.subtitle,
      generateDescriptionFromMetadata(ep),
    );
    const normalizedVideoUrl = pickNonEmptyString(
      ep?.video_url,
      ep?.render_url,
      ep?.mp4_url,
      sj?.video_url,
    );
    const normalizedThumbnailUrl =
      pickFirstValidImageUrl(
        ep?.thumbnail_url,
        ep?.cover_url,
        ep?.poster_url,
        ep?.cover_a_url,
        ep?.cover_b_url,
        sj?.thumbnail_url,
        sj?.covers?.coverAUrl,
        sj?.covers?.coverBUrl,
        sj?.customBookCoverUrl,
      ) ||
      extractThumbnailFromStoryboard(ep?.storyboard, sj) ||
      contactSheetUrl;
    const normalizedCoverUrl = pickFirstValidImageUrl(ep?.cover_url, normalizedThumbnailUrl);

    const rawStatus = String(ep?.status || "").trim().toLowerCase();
    let normalizedStatus = rawStatus || "drafting";
    if (
      COMPLETED_EPISODE_STATUSES.has(rawStatus) ||
      (Boolean(normalizedVideoUrl) &&
        !RENDERING_EPISODE_STATUSES.has(rawStatus) &&
        rawStatus !== "failed")
    ) {
      normalizedStatus = "completed";
    } else if (RENDERING_EPISODE_STATUSES.has(rawStatus)) {
      normalizedStatus = "rendering";
    }

    return {
      ...ep,
      status: normalizedStatus,
      raw_status: ep?.status || normalizedStatus,
      platform: normalizedPlatform,
      blueprint_id: blueprintId,
      file_number: fileNum,
      episode_number: fileNum,
      title: normalizedTitle,
      description: normalizedDescription,
      caption: pickNonEmptyString(ep?.caption, normalizedDescription),
      thumbnail_url: normalizedThumbnailUrl,
      cover_url: normalizedCoverUrl,
      video_url: normalizedVideoUrl,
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
  const completedEpisodes = enrichedEpisodes.filter(
    (ep) => ep.status === "completed" || Boolean(ep.video_url),
  );
  const maxFileNumber = enrichedEpisodes.reduce((maxVal, ep) => {
    const n = ep.file_number || 0;
    return n > maxVal ? n : maxVal;
  }, 0);

  // Active jobs & Editorial Brain state (never report stale >30m or orphan DB rows without live GitHub run)
  const nowMs = Date.now();
  const activeDbJobs =
    ghQueue.active_runs_count > 0
      ? enrichedEpisodes.filter(
          (ep) =>
            (ep.status === "drafting" || ep.status === "rendering") &&
            isTimestampRecent(ep.created_at, nowMs),
        )
      : [];
  const activeJobsCount = ghQueue.active_runs_count > 0 ? Math.max(activeDbJobs.length, ghQueue.active_runs_count) : 0;
  const isHuntThinking =
    ghQueue.active_runs_count > 0 &&
    (activeDbJobs.length === 0 ||
      activeDbJobs.some((ep) => ep.auto_generated === true && ep.status === "drafting"));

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
          latest_runs: ghQueue.latest_runs || ghQueue.runs,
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
