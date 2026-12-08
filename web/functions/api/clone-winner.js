export async function onRequest(context) {
  try {
    return await handleCloneWinnerRequest(context);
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

async function handleCloneWinnerRequest(context) {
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
        reason: "GEMINI_API_KEY not configured on Pages runtime; trigger GitHub Actions clone_winner.",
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

  const ep = body.episode || {};
  const sj = ep.script_json || {};
  const dna = ep.episode_dna || sj.episode_dna || {};
  const timeline = ep.timeline_map || sj.timeline_map || [];
  const diag = ep.forensic_diagnosis || sj.forensic_diagnosis || {};
  const playbook = body.playbook || {};
  const coveredTitles = Array.isArray(body.coveredTitles) ? body.coveredTitles : [];
  const channelHandle = String(body.channelHandle || "@.athar953").trim() || "@.athar953";

  const prompt = `You are replicating a PROVEN VIRAL FORMULA for "أَثَر" (${channelHandle}).
Generate **3 fresh, non-repeated Arabic episode concepts** ("استنساخ وصفة النجاح") that clone the exact psychological hook pattern, template rhythm, pacing, and ending question style of this winning episode — applied to NEW unrepeated books/laws/angles!

WINNING DNA: ${JSON.stringify(dna)}
WINNING TIMELINE: ${JSON.stringify(timeline)}
WINNING SUCCESS PINPOINT: ${JSON.stringify(diag.success_pinpoint || {})}
CHANNEL PLAYBOOK: ${JSON.stringify(playbook)}
ALREADY COVERED TOPICS (DO NOT REPEAT): ${JSON.stringify(coveredTitles.slice(0, 25))}

OUTPUT STRICT JSON:
{
  "ideas": [
    {
      "title": "...",
      "hook_preview": "...",
      "angle": "...",
      "book_suggestion": "...",
      "theme": "${ep.theme || sj.theme || "power"}",
      "platform": "${ep.platform || "tiktok"}",
      "target_duration_sec": ${Number(ep.target_duration_sec || 30)},
      "prompt_payload": "برومبت تفصيلي جاهز للإنتاج يحاكي نفس البنية النفسية والإيقاع لهذا الفيديو الناجح..."
    }
  ]
}`;

  const models = ["gemini-2.5-flash", "gemini-flash-latest"];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.7, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const parts = (data.candidates?.[0]?.content?.parts || []).filter((p) => p && !p.thought && p.text);
      const rawText = parts.map((p) => p.text).join("\n").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      const obj = JSON.parse(rawText);
      if (obj && Array.isArray(obj.ideas) && obj.ideas.length > 0) {
        return new Response(JSON.stringify({ ok: true, ideas: obj.ideas.slice(0, 3) }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
    } catch {
      // try next model
    }
  }

  return new Response(
    JSON.stringify({ ok: false, fallbackToActions: true, error: "Gemini clone request failed" }),
    { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } },
  );
}
