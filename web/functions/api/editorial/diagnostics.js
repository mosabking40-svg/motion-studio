import {
  getRequestHeader,
  jsonResponse,
  resolveGithubEnv,
  resolveSupabaseServiceEnv,
  safeUnhandledJsonError,
  scrubSecretText,
} from "../../../_shared/editorial-helpers.js";

const GITHUB_API_HEADERS = (token) => ({
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "Athar-Studio-Diagnostics/1.0",
});

function resolveDiagnosticsEnv(env, request) {
  const baseSupa = resolveSupabaseServiceEnv(env);
  const supaUrl = baseSupa.url;
  const serviceOrKey = String(
    (env && (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY)) || "",
  ).trim();
  const readKey = serviceOrKey || baseSupa.anonKey || "";

  const baseGh = resolveGithubEnv(env);
  const envGhToken = String(
    (env && (env.GITHUB_TOKEN || env.GITHUB_PAT || env.GH_TOKEN)) || "",
  ).trim();
  const headerGhToken = String(getRequestHeader(request, "X-GitHub-Token") || "").trim();
  const ghToken = envGhToken || headerGhToken;

  const headerOwner = String(getRequestHeader(request, "X-GitHub-Owner") || "").trim();
  const headerRepo = String(getRequestHeader(request, "X-GitHub-Repo") || "").trim();
  const owner = headerOwner && !envGhToken ? headerOwner : baseGh.owner;
  const repo = headerRepo && !envGhToken ? headerRepo : baseGh.repo;

  return {
    supaUrl,
    serviceOrKey,
    readKey,
    envGhToken,
    ghToken,
    owner,
    repo,
    fullRepo: `${owner}/${repo}`,
    secrets: [serviceOrKey, baseSupa.anonKey, envGhToken, headerGhToken].filter(Boolean),
  };
}

async function fetchWithTimeout(fetchImpl, url, init = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function safeReadErrorSnippet(res) {
  try {
    const text = await res.text();
    if (!text) return res.statusText || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        return String(parsed.message || parsed.error || parsed.hint || text).slice(0, 300);
      }
    } catch {
      // plain text fallback
    }
    return text.slice(0, 300);
  } catch {
    return res.statusText || `HTTP ${res.status}`;
  }
}

export async function handleDiagnosticsRequest(request, env, fetchImpl = fetch) {
  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "Method Not Allowed. Use GET." }, 405, {
      Allow: "GET",
    });
  }

  const nowIso = new Date().toISOString();
  const cfg = resolveDiagnosticsEnv(env, request);
  const incidents = [];
  const warnings = [];

  // 1. Core Env & Credential Audit
  if (!cfg.supaUrl) {
    incidents.push({
      id: "env-missing-supabase-url",
      fingerprint: "env-missing:SUPABASE_URL",
      severity: "critical",
      source: "Supabase",
      messageAr: "متغير البيئة SUPABASE_URL غير مضبوط على خادم Cloudflare Pages.",
      technicalDetails: [
        "missing_env: SUPABASE_URL (or VITE_SUPABASE_URL)",
        "impact: تعذر الاتصال بقاعدة البيانات وجداول الأفكار والحلقات.",
      ].join("\n"),
      timestamp: nowIso,
    });
  }

  if (!cfg.serviceOrKey) {
    incidents.push({
      id: "env-missing-supabase-key",
      fingerprint: "env-missing:SUPABASE_SERVICE_ROLE_KEY",
      severity: "critical",
      source: "Supabase",
      messageAr:
        "مفتاح الصلاحيات SUPABASE_SERVICE_ROLE_KEY / SUPABASE_KEY مفقود في بيئة الخادم.",
      technicalDetails: [
        "missing_env: SUPABASE_SERVICE_ROLE_KEY | SUPABASE_KEY",
        `anon_key_fallback_present: ${Boolean(cfg.readKey)}`,
        "impact: قد تفشل عمليات الاعتماد والرفض وكتابة الحلقات في Supabase.",
      ].join("\n"),
      timestamp: nowIso,
    });
  }

  if (!cfg.ghToken) {
    incidents.push({
      id: "env-missing-github-token",
      fingerprint: "env-missing:GITHUB_TOKEN",
      severity: "critical",
      source: "GitHub Actions",
      messageAr:
        "رمز الوصول GITHUB_TOKEN / GITHUB_PAT غير مضبوط — لا يمكن إطلاق الرندر أو فحص GitHub Actions.",
      technicalDetails: [
        "missing_env: GITHUB_TOKEN | GITHUB_PAT | GH_TOKEN",
        `repo: ${cfg.fullRepo}`,
        "impact: تعطل إطلاق workflow render-video.yml ومتابعة التشغيلات السحابية.",
      ].join("\n"),
      timestamp: nowIso,
    });
  } else if (!cfg.envGhToken) {
    warnings.push("GITHUB_TOKEN غير مضبوط على الخادم — تم استخدام رمز المتصفح المحلي مؤقتاً.");
  }

  if (!cfg.owner || !cfg.repo) {
    incidents.push({
      id: "env-missing-github-repo",
      fingerprint: "env-missing:GITHUB_REPO",
      severity: "critical",
      source: "GitHub Actions",
      messageAr: "إعدادات مستودع GitHub (GITHUB_OWNER / GITHUB_REPO) غير مكتملة.",
      technicalDetails: `GITHUB_OWNER=${cfg.owner || "(empty)"}\nGITHUB_REPO=${cfg.repo || "(empty)"}`,
      timestamp: nowIso,
    });
  }

  // 2. Lightweight Supabase Auth & Reachability Check
  let supabaseHealth;
  if (!cfg.supaUrl || !cfg.readKey) {
    supabaseHealth = {
      status: "unconfigured",
      ok: false,
      latency_ms: null,
      detail: "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY/SUPABASE_KEY missing",
    };
  } else {
    const start = Date.now();
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `${cfg.supaUrl}/rest/v1/editorial_pitches?select=id&limit=1`,
        {
          method: "GET",
          headers: {
            apikey: cfg.readKey,
            Authorization: `Bearer ${cfg.readKey}`,
            Accept: "application/json",
          },
        },
      );
      const latencyMs = Date.now() - start;
      if (res.status === 401 || res.status === 403) {
        const snippet = scrubSecretText(await safeReadErrorSnippet(res), cfg.secrets);
        supabaseHealth = {
          status: "error",
          ok: false,
          http_status: res.status,
          latency_ms: latencyMs,
          detail: `HTTP ${res.status}: ${snippet}`,
        };
        incidents.push({
          id: `supa-auth-${res.status}`,
          fingerprint: `supabase-auth:${res.status}`,
          severity: "critical",
          source: "Supabase",
          messageAr: `فشل التحقق من مفتاح Supabase (HTTP ${res.status}) — يرجى مراجعة SUPABASE_SERVICE_ROLE_KEY / SUPABASE_KEY.`,
          technicalDetails: [
            `endpoint: ${cfg.supaUrl}/rest/v1/editorial_pitches?select=id&limit=1`,
            `http_status: ${res.status}`,
            `latency_ms: ${latencyMs}`,
            `detail: ${snippet}`,
          ].join("\n"),
          timestamp: nowIso,
        });
      } else if (!res.ok) {
        const snippet = scrubSecretText(await safeReadErrorSnippet(res), cfg.secrets);
        supabaseHealth = {
          status: "error",
          ok: false,
          http_status: res.status,
          latency_ms: latencyMs,
          detail: `HTTP ${res.status}: ${snippet}`,
        };
        incidents.push({
          id: `supa-http-${res.status}`,
          fingerprint: `supabase-http:${res.status}`,
          severity: res.status >= 500 ? "critical" : "warning",
          source: "Supabase",
          messageAr: `استجابة غير سليمة من قاعدة بيانات Supabase (HTTP ${res.status}).`,
          technicalDetails: [
            `endpoint: ${cfg.supaUrl}/rest/v1/editorial_pitches?select=id&limit=1`,
            `http_status: ${res.status}`,
            `latency_ms: ${latencyMs}`,
            `detail: ${snippet}`,
          ].join("\n"),
          timestamp: nowIso,
        });
      } else {
        supabaseHealth = {
          status: "connected",
          ok: true,
          http_status: res.status,
          latency_ms: latencyMs,
          detail: "Supabase REST reachable",
        };
      }
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = scrubSecretText(
        err instanceof Error ? err.message : String(err),
        cfg.secrets,
      );
      supabaseHealth = {
        status: "error",
        ok: false,
        latency_ms: latencyMs,
        detail: msg,
      };
      incidents.push({
        id: "supa-network-error",
        fingerprint: "supabase-network-error",
        severity: "critical",
        source: "Supabase",
        messageAr: "تعذر الاتصال بخادم Supabase (انتهت المهلة أو خطأ شبكة).",
        technicalDetails: `endpoint: ${cfg.supaUrl}/rest/v1/editorial_pitches\nerror: ${msg}`,
        timestamp: nowIso,
      });
    }
  }

  // 3. GitHub Actions render-video.yml Last-5 Runs Audit
  let githubHealth;
  let recentRuns = [];

  if (!cfg.ghToken || !cfg.owner || !cfg.repo) {
    githubHealth = {
      status: "unconfigured",
      ok: false,
      latency_ms: null,
      repo: cfg.fullRepo,
      detail: "GITHUB_TOKEN / GITHUB_PAT not configured",
    };
  } else {
    const start = Date.now();
    const runsUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/actions/workflows/render-video.yml/runs?per_page=5`;
    try {
      const runsRes = await fetchWithTimeout(fetchImpl, runsUrl, {
        method: "GET",
        headers: GITHUB_API_HEADERS(cfg.ghToken),
      });
      const latencyMs = Date.now() - start;

      if (runsRes.status === 401 || runsRes.status === 403) {
        const snippet = scrubSecretText(await safeReadErrorSnippet(runsRes), cfg.secrets);
        const remaining = runsRes.headers?.get?.("x-ratelimit-remaining");
        const isRateLimit =
          runsRes.status === 403 &&
          (remaining === "0" || /rate\s*limit/i.test(snippet));

        githubHealth = {
          status: "error",
          ok: false,
          http_status: runsRes.status,
          latency_ms: latencyMs,
          repo: cfg.fullRepo,
          detail: isRateLimit ? `Rate limit exceeded (HTTP 403)` : `HTTP ${runsRes.status}: ${snippet}`,
        };

        if (isRateLimit) {
          warnings.push("تم بلوغ حد طلبات GitHub API مؤقتاً (Rate Limit 403).");
          incidents.push({
            id: "gh-rate-limit-403",
            fingerprint: "github-rate-limit-403",
            severity: "warning",
            source: "GitHub Actions",
            messageAr: "تم بلوغ حد طلبات GitHub API مؤقتاً (HTTP 403 Rate Limit).",
            technicalDetails: [
              `endpoint: ${runsUrl}`,
              `http_status: 403`,
              `x-ratelimit-remaining: ${remaining ?? "0"}`,
              `detail: ${snippet}`,
            ].join("\n"),
            timestamp: nowIso,
          });
        } else {
          incidents.push({
            id: `gh-auth-${runsRes.status}`,
            fingerprint: `github-auth:${runsRes.status}`,
            severity: "critical",
            source: "GitHub Actions",
            messageAr:
              runsRes.status === 401
                ? "رمز GITHUB_TOKEN / GITHUB_PAT منتهي الصلاحية أو غير صالح (HTTP 401)."
                : "صلاحيات GITHUB_TOKEN / GITHUB_PAT غير كافية للوصول إلى Actions (HTTP 403).",
            technicalDetails: [
              `endpoint: ${runsUrl}`,
              `repo: ${cfg.fullRepo}`,
              `http_status: ${runsRes.status}`,
              `detail: ${snippet}`,
            ].join("\n"),
            timestamp: nowIso,
            actionUrl: `https://github.com/${cfg.owner}/${cfg.repo}/actions/workflows/render-video.yml`,
          });
        }
      } else if (!runsRes.ok) {
        const snippet = scrubSecretText(await safeReadErrorSnippet(runsRes), cfg.secrets);
        githubHealth = {
          status: "error",
          ok: false,
          http_status: runsRes.status,
          latency_ms: latencyMs,
          repo: cfg.fullRepo,
          detail: `HTTP ${runsRes.status}: ${snippet}`,
        };
        incidents.push({
          id: `gh-runs-http-${runsRes.status}`,
          fingerprint: `github-runs-http:${runsRes.status}`,
          severity: runsRes.status >= 500 || runsRes.status === 404 ? "critical" : "warning",
          source: "GitHub Actions",
          messageAr:
            runsRes.status === 404
              ? `لم يتم العثور على مسار render-video.yml في المستودع ${cfg.fullRepo} (HTTP 404).`
              : `تعذر قراءة تشغيلات render-video.yml من GitHub Actions (HTTP ${runsRes.status}).`,
          technicalDetails: `endpoint: ${runsUrl}\nhttp_status: ${runsRes.status}\ndetail: ${snippet}`,
          timestamp: nowIso,
          actionUrl: `https://github.com/${cfg.owner}/${cfg.repo}/actions`,
        });
      } else {
        const runsPayload = await runsRes.json();
        const rawRuns = Array.isArray(runsPayload?.workflow_runs)
          ? runsPayload.workflow_runs.slice(0, 5)
          : [];

        recentRuns = rawRuns.map((r) => ({
          id: Number(r.id),
          run_number: Number.isFinite(Number(r.run_number)) ? Number(r.run_number) : null,
          status: String(r.status || "completed"),
          conclusion: r.conclusion ? String(r.conclusion) : null,
          created_at: r.created_at ? String(r.created_at) : null,
          updated_at: r.updated_at ? String(r.updated_at) : null,
          html_url: r.html_url ? String(r.html_url) : null,
          display_title: String(r.display_title || r.name || "render-video.yml"),
        }));

        githubHealth = {
          status: "connected",
          ok: true,
          http_status: runsRes.status,
          latency_ms: latencyMs,
          repo: cfg.fullRepo,
          detail: `Inspected ${recentRuns.length} recent render-video.yml runs`,
        };

        const latestRun = recentRuns[0] || null;
        const latestSucceeded = Boolean(latestRun && latestRun.conclusion === "success");
        const failedRuns = recentRuns.filter((r) => r.conclusion === "failure");
        const jobDetails = await Promise.all(
          failedRuns.map(async (run) => {
            const jobsUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/actions/runs/${encodeURIComponent(String(run.id))}/jobs`;
            let failedJobName = "Unknown Job";
            let failedStepName = "Unknown Step";
            let jobsNote = "";

            try {
              const jobsRes = await fetchWithTimeout(fetchImpl, jobsUrl, {
                method: "GET",
                headers: GITHUB_API_HEADERS(cfg.ghToken),
              });
              if (jobsRes.ok) {
                const jobsJson = await jobsRes.json();
                const jobs = Array.isArray(jobsJson?.jobs) ? jobsJson.jobs : [];
                const failedJob =
                  jobs.find((j) => j?.conclusion === "failure") ||
                  jobs.find(
                    (j) =>
                      j?.conclusion &&
                      j.conclusion !== "success" &&
                      j.conclusion !== "skipped",
                  ) ||
                  jobs[0];
                if (failedJob) {
                  failedJobName = String(failedJob.name || "Unnamed Job");
                  const steps = Array.isArray(failedJob.steps) ? failedJob.steps : [];
                  const failedStep =
                    steps.find((s) => s?.conclusion === "failure") ||
                    steps.find(
                      (s) =>
                        s?.conclusion &&
                        s.conclusion !== "success" &&
                        s.conclusion !== "skipped",
                    ) ||
                    null;
                  if (failedStep?.name) {
                    failedStepName = String(failedStep.name);
                  }
                }
              } else {
                jobsNote = `jobs_http_status: ${jobsRes.status}`;
              }
            } catch (err) {
              jobsNote = `jobs_fetch_error: ${scrubSecretText(
                err instanceof Error ? err.message : String(err),
                cfg.secrets,
              )}`;
            }

            const workflowName = "render-video.yml";
            const runIdentifier =
              Number.isFinite(Number(run.id)) && Number(run.id) > 0
                ? String(run.id)
                : run.run_number !== null && Number.isFinite(Number(run.run_number))
                  ? `num-${run.run_number}`
                  : `ts-${run.created_at || run.updated_at || nowIso}`;
            const runLabel = run.run_number !== null ? `#${run.run_number}` : `#${runIdentifier}`;
            const isHistorical = Boolean(latestSucceeded && run.id !== latestRun?.id);
            return {
              id: `gh-run-failure-${runIdentifier}`,
              fingerprint: `github-actions:${workflowName}:${runIdentifier}:${failedJobName}:${failedStepName}`,
              severity: isHistorical ? "warning" : "critical",
              historical: isHistorical,
              source: "GitHub Actions",
              messageAr: isHistorical
                ? `تنبيه تاريخي: فشل سابق لـ render-video.yml ${runLabel} — الوظيفة «${failedJobName}» عند الخطوة «${failedStepName}» (أحدث تشغيل نجح)`
                : `فشل تشغيل render-video.yml ${runLabel} — الوظيفة «${failedJobName}» عند الخطوة «${failedStepName}»`,
              technicalDetails: [
                `workflow: render-video.yml`,
                `run_id: ${run.id}`,
                `run_number: ${run.run_number ?? "N/A"}`,
                `display_title: ${run.display_title}`,
                `failed_job: ${failedJobName}`,
                `failed_step: ${failedStepName}`,
                `status: ${run.status}`,
                `conclusion: ${run.conclusion}`,
                `historical: ${isHistorical}`,
                `created_at: ${run.created_at || ""}`,
                `updated_at: ${run.updated_at || ""}`,
                ...(jobsNote ? [jobsNote] : []),
              ].join("\n"),
              timestamp: run.updated_at || run.created_at || nowIso,
              ...(run.html_url ? { actionUrl: run.html_url } : {}),
            };
          }),
        );

        incidents.push(...jobDetails);
      }
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = scrubSecretText(
        err instanceof Error ? err.message : String(err),
        cfg.secrets,
      );
      githubHealth = {
        status: "error",
        ok: false,
        latency_ms: latencyMs,
        repo: cfg.fullRepo,
        detail: msg,
      };
      incidents.push({
        id: "gh-network-error",
        fingerprint: "github-network-error",
        severity: "critical",
        source: "GitHub Actions",
        messageAr: "تعذر الاتصال بـ GitHub Actions API (انتهت المهلة أو خطأ شبكة).",
        technicalDetails: `endpoint: ${runsUrl}\nrepo: ${cfg.fullRepo}\nerror: ${msg}`,
        timestamp: nowIso,
      });
    }
  }

  const hasCritical = incidents.some((inc) => inc.severity === "critical");
  const allOk = supabaseHealth.ok && githubHealth.ok && !hasCritical;

  return jsonResponse(
    {
      ok: allOk,
      checked_at: nowIso,
      env_audit: {
        supabase_url_present: Boolean(cfg.supaUrl),
        supabase_key_present: Boolean(cfg.serviceOrKey),
        github_token_present: Boolean(cfg.ghToken),
        github_repo: cfg.fullRepo,
      },
      supabase: supabaseHealth,
      github_actions: githubHealth,
      latest_run: recentRuns[0] || null,
      recent_runs: recentRuns,
      incidents,
      warnings,
    },
    200,
  );
}

export async function onRequest(context) {
  try {
    return await handleDiagnosticsRequest(context.request, context.env, fetch);
  } catch (err) {
    return safeUnhandledJsonError(err, "Editorial diagnostics error");
  }
}
