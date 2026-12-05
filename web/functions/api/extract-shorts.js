const DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const VALID_THEMES = new Set(["power", "mind", "habits"]);
const VALID_TEMPLATES = new Set([
  "hook",
  "comparison",
  "stat_timeline",
  "cutout_story",
  "book_reveal",
  "peak_quote",
  "practical",
]);

function cleanLabel(text) {
  return String(text || "").replace(DIACRITICS_RE, "").replace(/\s+/g, " ").trim();
}

function buildShortsPrompt(episode, channelHandle = "@.athar953") {
  const sj = episode && typeof episode.script_json === "object" && episode.script_json ? episode.script_json : {};
  const theme = VALID_THEMES.has(String(episode.theme || sj.theme || "").toLowerCase())
    ? String(episode.theme || sj.theme).toLowerCase()
    : "power";
  const titleAr = cleanLabel(episode.title || sj.title || episode.user_prompt || "حلقة أثر");
  const bookAr = cleanLabel(sj.book_title_ar || "");
  const bookEn = String(sj.book_title_en || "").trim();
  const authorAr = cleanLabel(sj.author_ar || "");
  const authorEn = String(sj.author_en || "").trim();
  const coverQ = String(sj.cover_search_query_en || "").trim();
  const scenes = Array.isArray(sj.scenes) ? sj.scenes : [];
  const sourceLines = scenes
    .map((sc, idx) => {
      const ch = cleanLabel(sc.chapterTitle || "");
      const txt = cleanLabel(sc.displayText || sc.spokenText || "");
      return txt ? `- Scene ${idx + 1}: ${ch ? `[${ch}] ` : ""}${txt}` : "";
    })
    .filter(Boolean)
    .join("\n");

  return `You are the Lead Director & Behavioral Strategist for "أَثَر" (${channelHandle}).
Read the 16:9 YouTube episode below and extract the 3 strongest standalone 25-30s (9:16) vertical Shorts.

PARENT METADATA:
- Title: "${titleAr}"
- Theme (keep identical on all 3): "${theme}"
- Book (AR/EN): "${bookAr}" / "${bookEn}"
- Author (AR/EN): "${authorAr}" / "${authorEn}"
- Cover Search Query (EN): "${coverQ}"

SOURCE SCENES:
${sourceLines || episode.user_prompt || titleAr}

8 BEHAVIORAL RULES:
1. Zeigarnik Hook: Scene01 opens with a paradox/hidden cost (NEVER "في كتاب كذا..."); delay book_reveal to Scene02.
2. Loss Aversion: Frame hookHeadline, title, cover_a_headline, cover_b_headline around hidden loss/mistake.
3. Orienting Response: Every scene sets varied non-repeating template from hook, book_reveal, comparison, stat_timeline, cutout_story, peak_quote, practical.
4. Real Visual Query Grounding: Unique concrete 2-5 word visual_search_query_en on every scene (no abstract filler words).
5. Self-Reference Effect: Include an everyday 2nd-person micro-scenario.
6. Cognitive Dissonance Ending: Scene05 ends with a sharp polarizing either/or question (... أم ...؟).
7. Peak-End Rule: Include one peak_quote scene.
8. Dual-Track Arabic TTS Rules: Output BOTH "narration" (clean zero diacritics for captions) and "narration_tashkeel" (exact same words in same order with complete accurate Arabic diacritics التشكيل الكامل on every word — e.g., يَسْهُلُ, نِيكُولُو مِكْيَافِيلِّي — plus natural punctuation ، — … for breathing cadence); spell numbers in Arabic words inside narration while keeping digits clean on cards; ~65-72 words per Short across 5 scenes.

Return ONLY valid JSON:
{
  "shorts": [
    {
      "theme": "${theme}",
      "title": "...",
      "cover_headline": "...",
      "cover_a_headline": "...",
      "cover_b_headline": "...",
      "subtitle": "...",
      "book_title_ar": "${bookAr}",
      "book_title_en": "${bookEn}",
      "author_ar": "${authorAr}",
      "author_en": "${authorEn}",
      "cover_search_query_en": "${coverQ}",
      "caption": "... + 5 Arabic hashtags",
      "pinned_comment": "...",
      "hashtags": ["#أثر", "#علم_النفس", "#ملخص_كتاب", "#تطوير_الذات", "#كتب"],
      "publish_kit": {
        "title": "...",
        "cover_text_a": "...",
        "cover_text_b": "...",
        "caption": "...",
        "pinned_comment": "..."
      },
      "scenes": [ ...5 scenes... ]
    }
  ]
}`;
}

function normalizeShort(raw, parentEp, idx, usedQueries) {
  const sj = parentEp.script_json || {};
  const theme = VALID_THEMES.has(String(parentEp.theme || sj.theme || raw.theme || "").toLowerCase())
    ? String(parentEp.theme || sj.theme || raw.theme).toLowerCase()
    : "power";
  const rawPk = raw.publish_kit && typeof raw.publish_kit === "object" ? raw.publish_kit : {};
  const title = cleanLabel(rawPk.title || raw.title) || `مقطع قصير ${idx + 1}`;
  const coverA = cleanLabel(raw.cover_a_headline || rawPk.cover_text_a || raw.cover_headline) || title;
  const coverB = cleanLabel(raw.cover_b_headline || rawPk.cover_text_b || raw.subtitle) || coverA;
  const caption = cleanLabel(rawPk.caption || raw.caption) || `${title}\n\n#أثر #علم_النفس #كتب #تطوير_الذات #ملخص_كتاب`;
  const pinnedComment = cleanLabel(rawPk.pinned_comment || raw.pinned_comment) || "أيهما برأيك أقرب للواقع؟ شاركنا في التعليقات.";
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  let prevTpl = "";

  const scenes = rawScenes.slice(0, 6).map((sc, sIdx) => {
    const rawSpoken = String(sc.narration_tashkeel || sc.spokenText || sc.narration || sc.displayText || "")
      .replace(/\.{3,}|…+/g, "…")
      .replace(/\s*[—–]{1,2}\s*/g, " — ")
      .replace(/\s+/g, " ")
      .trim();
    const rawDisplay = cleanLabel(sc.narration || sc.displayText || sc.narration_tashkeel || sc.spokenText || "");
    const spokenTokens = rawSpoken.split(/\s+/).filter(Boolean);
    const spokenWords = spokenTokens.filter((t) => cleanLabel(t).replace(/[.,،؛:!؟"'«»()\-—–…]/g, "").length > 0);
    const displayWords = rawDisplay.split(/\s+/).filter((t) => t.replace(/[.,،؛:!؟"'«»()\-—–…]/g, "").length > 0);
    const syncedDisplay = (
      displayWords.length === spokenWords.length && displayWords.length > 0
        ? displayWords
        : spokenWords.map((t) => cleanLabel(t).replace(/[…—–]/g, "")).filter(Boolean)
    ).join(" ");
    const finalTashkeel = spokenTokens.join(" ");

    let tpl = String(sc.template || "").trim().toLowerCase();
    if (!VALID_TEMPLATES.has(tpl)) {
      tpl = sIdx === 0 ? "hook" : sIdx === 1 ? "book_reveal" : sIdx === rawScenes.length - 1 ? "practical" : "cutout_story";
    }
    if (tpl === prevTpl) {
      const order = ["cutout_story", "practical", "peak_quote", "book_reveal", "hook"];
      tpl = order.find((c) => c !== prevTpl && !(sIdx === 0 && c === "book_reveal")) || "cutout_story";
    }
    prevTpl = tpl;

    let query = String(sc.visual_search_query_en || "").replace(/[^A-Za-z0-9\s\-']/g, " ").trim();
    if (!query || query.split(/\s+/).length < 2 || usedQueries.has(query.toLowerCase())) {
      query = `${sj.book_title_en || "editorial"} documentary scene ${idx + 1} ${sIdx + 1}`.trim();
    }
    usedQueries.add(query.toLowerCase());

    return {
      ...sc,
      id: `Scene0${sIdx + 1}`,
      template: tpl,
      visual_search_query_en: query,
      narration: syncedDisplay,
      narration_tashkeel: finalTashkeel,
      displayText: syncedDisplay,
      spokenText: finalTashkeel,
    };
  });

  const tsPart = Date.now().toString(36);
  const slug = `athar-tt-${tsPart}-${idx + 1}`;
  const publish_kit = {
    title,
    cover_text_a: coverA.split(/\s+/).slice(0, 5).join(" "),
    cover_text_b: coverB.split(/\s+/).slice(0, 5).join(" "),
    caption,
    pinned_comment: pinnedComment,
  };

  const script_json = {
    slug,
    platform: "tiktok",
    theme,
    themeMode: "resolved",
    targetDurationSec: 28,
    parentEpisodeId: parentEp.id,
    extractIndex: idx + 1,
    title,
    coverHeadline: coverA,
    cover_a_headline: coverA,
    cover_b_headline: coverB,
    subtitle: cleanLabel(raw.subtitle) || scenes[0]?.displayText || title,
    voice: "ar-SA-HamedNeural",
    book_title_ar: cleanLabel(raw.book_title_ar || sj.book_title_ar || ""),
    book_title_en: String(raw.book_title_en || sj.book_title_en || "").trim(),
    author_ar: cleanLabel(raw.author_ar || sj.author_ar || ""),
    author_en: String(raw.author_en || sj.author_en || "").trim(),
    cover_search_query_en: String(raw.cover_search_query_en || sj.cover_search_query_en || "").trim(),
    ...(sj.bookCoverPath ? { bookCoverPath: sj.bookCoverPath } : {}),
    postKit: {
      caption,
      hashtags: Array.isArray(raw.hashtags) && raw.hashtags.length ? raw.hashtags : ["#أثر", "#علم_النفس", "#كتب"],
      pinnedComment,
    },
    publish_kit,
    scenes,
  };

  return {
    slug,
    platform: "tiktok",
    theme,
    target_duration_sec: 28,
    user_prompt: `مقطع قصير مستخرج (${idx + 1}/3) من حلقة: ${cleanLabel(parentEp.title || sj.title || parentEp.slug)}\n${title}`,
    status: "script_ready",
    title,
    cover_headline: coverA,
    caption,
    pinned_comment: pinnedComment,
    publish_kit,
    script_json,
  };
}

export async function onRequest(context) {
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
        reason: "GEMINI_API_KEY not configured in Pages runtime; dispatch extract_shorts via GitHub Actions.",
      }),
      {
        status: 501,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      },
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

  const parentEpisode = body && body.episode;
  if (!parentEpisode || parentEpisode.platform !== "youtube") {
    return new Response(JSON.stringify({ ok: false, error: "Valid YouTube 16:9 episode payload required" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const channelHandle = String(body.channelHandle || "@.athar953").trim() || "@.athar953";
  const prompt = buildShortsPrompt(parentEpisode, channelHandle);
  const models = ["gemini-2.5-flash", "gemini-flash-latest"];
  let parsed = null;
  let lastError = "";

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.65, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      const parts = (data.candidates?.[0]?.content?.parts || []).filter((p) => p && !p.thought && p.text);
      const rawText = parts.map((p) => p.text).join("\n").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      const obj = JSON.parse(rawText);
      if (obj && Array.isArray(obj.shorts) && obj.shorts.length > 0) {
        parsed = obj;
        break;
      }
      lastError = `${model}: missing shorts array`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (!parsed) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        error: lastError || "Gemini extraction failed",
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      },
    );
  }

  const usedQueries = new Set();
  const shorts = parsed.shorts.slice(0, 3).map((raw, idx) => normalizeShort(raw, parentEpisode, idx, usedQueries));

  return new Response(JSON.stringify({ ok: true, shorts }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
