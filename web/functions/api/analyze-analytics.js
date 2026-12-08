function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function resolveImagePart(src) {
  const s = String(src || "").trim();
  if (!s) return null;
  if (s.startsWith("data:image/")) {
    const comma = s.indexOf(",");
    const header = s.slice(5, comma).split(";")[0];
    const data = s.slice(comma + 1);
    return { inline_data: { mime_type: header || "image/jpeg", data } };
  }
  if (s.startsWith("http://") || s.startsWith("https://")) {
    try {
      const res = await fetch(s);
      if (!res.ok) return null;
      const ctype = (res.headers.get("content-type") || "image/png").split(";")[0].trim();
      const buf = await res.arrayBuffer();
      return {
        inline_data: {
          mime_type: ctype.startsWith("image/") ? ctype : "image/png",
          data: arrayBufferToBase64(buf),
        },
      };
    } catch {
      return null;
    }
  }
  return null;
}

async function callGeminiJson(geminiKey, parts, temperature = 0.25) {
  const models = ["gemini-2.5-flash", "gemini-flash-latest"];
  let lastError = "";
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      const textParts = (data.candidates?.[0]?.content?.parts || []).filter((p) => p && !p.thought && p.text);
      const rawText = textParts.map((p) => p.text).join("\n").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      return JSON.parse(rawText);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || "Gemini API call failed");
}

export async function onRequest(context) {
  try {
    return await handleAnalyzeAnalyticsRequest(context);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        error: err instanceof Error ? err.message : String(err || "Unexpected server error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}

async function handleAnalyzeAnalyticsRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const geminiKey = String((env && env.GEMINI_API_KEY) || "").trim();
  if (!geminiKey) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        reason: "GEMINI_API_KEY not set in Pages runtime; falling back to GitHub Actions forensic workflow.",
      }),
      { status: 501, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const action =
    body.action === "diagnose"
      ? "diagnose"
      : body.action === "batch_diagnose"
        ? "batch_diagnose"
        : "extract";
  const channelHandle = String(body.channelHandle || "@.athar953").trim() || "@.athar953";
  const episode = body.episode || {};
  const platform = String(episode.platform || "tiktok");

  try {
    if (action === "extract") {
      const images = Array.isArray(body.images) ? body.images : [];
      const snapshotHours = Number(body.snapshotHours || 24);
      const parts = [
        {
          text: `You are analyzing ${platform.toUpperCase()} Studio analytics screenshot(s) captured at ~${snapshotHours} hours.
Extract exact numeric metrics cleanly into STRICT JSON (use null when not visible):
{
  "platform": "${platform}",
  "snapshot_hours": ${snapshotHours},
  "views": 0,
  "avg_watch_sec": null,
  "retention_pct": null,
  "completion_pct": null,
  "drop_off_sec": null,
  "likes": 0,
  "saves": 0,
  "shares": 0,
  "comments": 0,
  "new_followers": 0,
  "ctr_pct": null,
  "retention_curve_notes": "وصف مختصر لمنحنى الاحتفاظ بالمشاهدين بالعربية"
}`,
        },
      ];
      for (const img of images.slice(0, 6)) {
        const part = await resolveImagePart(img);
        if (part) parts.push(part);
      }
      if (parts.length < 2) {
        return new Response(JSON.stringify({ ok: false, error: "No valid screenshot images provided" }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
      const metrics = await callGeminiJson(geminiKey, parts, 0.15);
      return new Response(JSON.stringify({ ok: true, metrics }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    if (action === "batch_diagnose") {
      const items = Array.isArray(body.episodes) ? body.episodes.slice(0, 12) : [];
      const diagnosedHistory = Array.isArray(body.diagnosedEpisodes) ? body.diagnosedEpisodes : [];
      const diagnoses = [];
      for (const item of items) {
        const epObj = item.episode || {};
        const sjItem = epObj.script_json || {};
        const mObj = item.metrics || {};
        const bPrompt = `You are the Lead Behavioral Video Analyst for "أَثَر" (${channelHandle}).
Diagnose this synced episode from its real metrics cleanly into JSON:
TITLE: ${epObj.title || sjItem.title || ""}
DNA: ${JSON.stringify(epObj.episode_dna || sjItem.episode_dna || {})}
TIMELINE: ${JSON.stringify((epObj.timeline_map || sjItem.timeline_map || []).slice(0, 8))}
METRICS: ${JSON.stringify(mObj)}
Output STRICT JSON:
{
  "performance_tier": "S | A | B | C",
  "composite_score": 78,
  "breakdown_scores": { "attention_grab": 80, "video_completion": 72, "saves_and_shares": 84, "debate_and_comments": 75 },
  "drop_off_pinpoint": { "scene_index": 2, "timestamp_label": "00:05 - 00:10", "start_sec": 5.0, "end_sec": 10.0, "visual_headline": "...", "narration_excerpt": "...", "diagnosis": "..." },
  "success_pinpoint": { "scene_indices": [1], "dominant_driver": "...", "highlight_quote": "...", "diagnosis": "..." },
  "actionable_rules": ["..."],
  "scene_verdicts": []
}`;
        try {
          const diag = await callGeminiJson(geminiKey, [{ text: bPrompt }], 0.25);
          diagnoses.push({ episode_id: epObj.id, diagnosis: diag });
        } catch {
          // skip failed item individually
        }
      }

      const combined = [
        ...diagnosedHistory.filter((d) => !diagnoses.some((x) => x.episode_id === d.id)),
        ...diagnoses.map((d) => {
          const src = items.find((i) => i.episode?.id === d.episode_id)?.episode || {};
          const sjSrc = src.script_json || {};
          return {
            id: d.episode_id,
            title: src.title || sjSrc.title || "",
            platform: src.platform || "tiktok",
            score: d.diagnosis?.composite_score || 60,
            tier: d.diagnosis?.performance_tier || "B",
            dna: src.episode_dna || sjSrc.episode_dna || {},
            diagnosis: d.diagnosis,
          };
        }),
      ].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

      const top3 = combined.slice(0, 3);
      const bottom2 = combined.filter((x) => !top3.includes(x)).reverse().slice(0, 2);
      let playbook = null;
      if (combined.length > 0) {
        const pbPrompt = `Synthesize live Channel Playbook ("دستور القناة الحي") for ${channelHandle} contrasting TOP vs BOTTOM:
TOP 3: ${JSON.stringify(top3)}
BOTTOM 2: ${JSON.stringify(bottom2)}
Output STRICT JSON:
{
  "winning_hooks": ["..."],
  "winning_templates": ["comparison", "stat_timeline", "peak_quote"],
  "winning_angles": ["..."],
  "winning_debate_styles": ["..."],
  "optimal_duration_sec": { "tiktok": 27, "youtube": 240 },
  "drop_off_traps_to_avoid": ["..."]
}`;
        const synth = await callGeminiJson(geminiKey, [{ text: pbPrompt }], 0.25);
        playbook = {
          ...synth,
          top_blueprints: top3.map((w) => ({
            episode_id: w.id,
            title: w.title,
            composite_score: w.score,
            hook_pattern: w.dna?.hook_pattern || "",
            winning_formula: w.diagnosis?.success_pinpoint?.diagnosis || "",
          })),
          cautionary_examples: bottom2.map((c) => ({
            episode_id: c.id,
            title: c.title,
            composite_score: c.score,
            drop_off_reason: c.diagnosis?.drop_off_pinpoint?.diagnosis || "",
          })),
          diagnosed_count: combined.length,
          updated_at: new Date().toISOString(),
        };
      }

      return new Response(JSON.stringify({ ok: true, diagnoses, playbook }), {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    // action === "diagnose": Forensic Diagnosis + Live Playbook synthesis
    const sj = episode.script_json || {};
    const timeline = episode.timeline_map || sj.timeline_map || [];
    const dna = episode.episode_dna || sj.episode_dna || {};
    const publishKit = episode.publish_kit || sj.publish_kit || {};
    const metrics = body.metrics || {};
    const diagnosedHistory = Array.isArray(body.diagnosedEpisodes) ? body.diagnosedEpisodes : [];

    const diagPrompt = `You are the Lead Behavioral Video Analyst for "أَثَر" (${channelHandle}).
Cross-reference measured audience analytics directly against EVERY rendered scene in timeline_map, episode_dna, and publish_kit.

EPISODE DNA:
${JSON.stringify(dna)}

TIMELINE MAP (exact ms per scene):
${JSON.stringify(timeline)}

PUBLISH KIT:
${JSON.stringify(publishKit)}

MEASURED METRICS:
${JSON.stringify(metrics)}

CHANNEL BENCHMARK HISTORY (${diagnosedHistory.length} diagnosed videos):
${JSON.stringify(diagnosedHistory.slice(0, 10))}

Output STRICT JSON in clean Arabic (no heavy diacritics):
{
  "performance_tier": "viral | strong | average | underperforming",
  "composite_score": 78,
  "breakdown_scores": {
    "attention_grab": 80,
    "video_completion": 72,
    "saves_and_shares": 84,
    "debate_and_comments": 75
  },
  "drop_off_pinpoint": {
    "scene_index": 2,
    "timestamp_label": "00:05 - 00:10",
    "start_sec": 5.0,
    "end_sec": 10.0,
    "visual_headline": "...",
    "narration_excerpt": "...",
    "diagnosis": "سبب التسرب في هذا المشهد بالذات..."
  },
  "success_pinpoint": {
    "scene_indices": [1, 4],
    "dominant_driver": "...",
    "highlight_quote": "...",
    "diagnosis": "سبب النجاح والتفاعل في هذه المشاهد..."
  },
  "actionable_rules": ["...", "..."],
  "scene_verdicts": [
    { "scene_index": 1, "status": "win | drop_off | neutral", "reason": "..." }
  ]
}`;

    const diagnosis = await callGeminiJson(geminiKey, [{ text: diagPrompt }], 0.25);

    // Recompute live channel playbook contrasting winners vs underperformers
    const combined = [
      ...diagnosedHistory.filter((d) => d.id !== episode.id),
      {
        id: episode.id,
        title: episode.title || sj.title || "",
        platform,
        score: diagnosis.composite_score,
        tier: diagnosis.performance_tier,
        dna,
        diagnosis,
      },
    ].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

    const top3 = combined.slice(0, 3);
    const bottom2 = combined.filter((x) => !top3.includes(x)).reverse().slice(0, 2);

    const pbPrompt = `Synthesize the live Channel Playbook ("دستور القناة الحي") contrasting TOP 3 WINNERS vs BOTTOM CAUTIONARY episodes:
TOP 3: ${JSON.stringify(top3)}
BOTTOM 2: ${JSON.stringify(bottom2)}
Output STRICT JSON:
{
  "winning_hooks": ["..."],
  "winning_templates": ["comparison", "stat_timeline", "peak_quote"],
  "winning_angles": ["..."],
  "winning_debate_styles": ["..."],
  "optimal_duration_sec": { "tiktok": 27, "youtube": 240 },
  "drop_off_traps_to_avoid": ["..."]
}`;

    const synth = await callGeminiJson(geminiKey, [{ text: pbPrompt }], 0.25);
    const playbook = {
      ...synth,
      top_blueprints: top3.map((w) => ({
        episode_id: w.id,
        title: w.title,
        composite_score: w.score,
        hook_pattern: w.dna?.hook_pattern || "",
        winning_formula: w.diagnosis?.success_pinpoint?.diagnosis || "",
      })),
      cautionary_examples: bottom2.map((c) => ({
        episode_id: c.id,
        title: c.title,
        composite_score: c.score,
        drop_off_reason: c.diagnosis?.drop_off_pinpoint?.diagnosis || "",
      })),
      covered_topics_memory: Array.isArray(body.contentMemory) ? body.contentMemory.slice(0, 30) : [],
      diagnosed_count: combined.length,
      updated_at: new Date().toISOString(),
    };

    return new Response(JSON.stringify({ ok: true, diagnosis, playbook }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}
