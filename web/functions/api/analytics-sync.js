function normalizeAr(text) {
  return String(text || "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s#]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function matchVideoToEpisode(videoTitle, episodes) {
  const cleanTitle = normalizeAr(videoTitle);
  if (!cleanTitle) return null;

  const numMatch = /(?:#|ملف\s*#?)(\d{1,3})/.exec(videoTitle || "");
  if (numMatch) {
    const numVal = Number(numMatch[1]);
    const byNum = episodes.find(
      (e) => Number(e.file_number || e.script_json?.file_number || 0) === numVal,
    );
    if (byNum) return { episode: byNum, confidence: 0.99 };
  }

  const vTokens = new Set(cleanTitle.split(" ").filter((w) => w.length >= 2));
  let best = null;
  let bestScore = 0;

  for (const ep of episodes) {
    const epTitle = normalizeAr(ep.title || ep.script_json?.title || ep.user_prompt || "");
    if (!epTitle) continue;
    if (cleanTitle.includes(epTitle) || epTitle.includes(cleanTitle)) {
      return { episode: ep, confidence: 0.94 };
    }
    const eTokens = epTitle.split(" ").filter((w) => w.length >= 2);
    if (!eTokens.length) continue;
    const overlap = eTokens.filter((t) => vTokens.has(t)).length / Math.max(1, eTokens.length);
    if (overlap > bestScore) {
      bestScore = overlap;
      best = ep;
    }
  }

  return best && bestScore >= 0.42 ? { episode: best, confidence: Number(bestScore.toFixed(2)) } : null;
}

async function syncYouTubeStats(env, handle, youtubeChannelId, episodes) {
  const ytKey = String((env && env.YOUTUBE_API_KEY) || "").trim();
  const clientId = String((env && env.YOUTUBE_CLIENT_ID) || "").trim();
  const clientSecret = String((env && env.YOUTUBE_CLIENT_SECRET) || "").trim();
  const refreshToken = String((env && env.YOUTUBE_REFRESH_TOKEN) || "").trim();

  let accessToken = "";
  if (clientId && clientSecret && refreshToken) {
    const tokRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (tokRes.ok) {
      const tokJson = await tokRes.json();
      accessToken = tokJson.access_token || "";
    }
  }

  if (!accessToken && !ytKey) {
    return {
      status: "unconfigured",
      message: "أضف YOUTUBE_API_KEY أو OAuth في إعدادات الخادم لمزامنة YouTube تلقائياً.",
      matches: [],
    };
  }

  const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
  const authSuffix = accessToken ? "" : `&key=${encodeURIComponent(ytKey)}`;

  try {
    let channelUrl = "";
    if (youtubeChannelId) {
      channelUrl = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id=${encodeURIComponent(youtubeChannelId)}${authSuffix}`;
    } else if (accessToken && !handle) {
      channelUrl = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true`;
    } else {
      const hClean = handle.startsWith("@") ? handle : `@${handle}`;
      channelUrl = `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&forHandle=${encodeURIComponent(hClean)}${authSuffix}`;
    }

    const chRes = await fetch(channelUrl, { headers });
    if (!chRes.ok) {
      return { status: "error", message: `YouTube API HTTP ${chRes.status}`, matches: [] };
    }
    const chData = await chRes.json();
    const uploadsPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId) {
      return { status: "empty", message: "لم يتم العثور على قائمة الفيديوهات لهذه القناة في YouTube.", matches: [] };
    }

    const plUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=25&playlistId=${encodeURIComponent(uploadsPlaylistId)}${authSuffix}`;
    const plRes = await fetch(plUrl, { headers });
    const plData = plRes.ok ? await plRes.json() : { items: [] };
    const videoIds = (plData.items || []).map((i) => i.snippet?.resourceId?.videoId).filter(Boolean);
    if (!videoIds.length) {
      return { status: "empty", message: "لا توجد مقاطع منشورة في قناة YouTube بعد.", matches: [] };
    }

    const vidsUrl = `https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=${encodeURIComponent(videoIds.join(","))}${authSuffix}`;
    const vidsRes = await fetch(vidsUrl, { headers });
    const vidsData = vidsRes.ok ? await vidsRes.json() : { items: [] };

    const matches = [];
    for (const v of vidsData.items || []) {
      const vTitle = v.snippet?.title || "";
      const hit = matchVideoToEpisode(vTitle, episodes);
      if (!hit) continue;
      const st = v.statistics || {};
      matches.push({
        episode_id: hit.episode.id,
        episode_title: hit.episode.title || vTitle,
        matched_video_title: vTitle,
        confidence: hit.confidence,
        platform: hit.episode.platform || "youtube",
        views: Number(st.viewCount || 0),
        likes: Number(st.likeCount || 0),
        comments: Number(st.commentCount || 0),
        shares: 0,
        saves: 0,
        retention_notes: `مزامنة آلية عبر YouTube API (${v.id})`,
      });
    }

    return {
      status: "ok",
      message: `تمت مطابقة ${matches.length} مقطع من YouTube تلقائياً.`,
      matches,
    };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : String(err),
      matches: [],
    };
  }
}

async function syncTikTokStats(env, handle, episodes) {
  const token = String((env && env.TIKTOK_ACCESS_TOKEN) || "").trim();
  if (token) {
    try {
      const res = await fetch(
        "https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,like_count,comment_count,share_count,view_count",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ max_count: 20 }),
        },
      );
      if (res.ok) {
        const data = await res.json();
        const videos = data.data?.videos || [];
        const matches = [];
        for (const v of videos) {
          const vTitle = v.title || v.video_description || "";
          const hit = matchVideoToEpisode(vTitle, episodes);
          if (!hit) continue;
          matches.push({
            episode_id: hit.episode.id,
            episode_title: hit.episode.title || vTitle,
            matched_video_title: vTitle.slice(0, 80),
            confidence: hit.confidence,
            platform: "tiktok",
            views: Number(v.view_count || 0),
            likes: Number(v.like_count || 0),
            comments: Number(v.comment_count || 0),
            shares: Number(v.share_count || 0),
            saves: 0,
            retention_notes: `مزامنة رسمية عبر TikTok API (${v.id})`,
          });
        }
        return {
          status: "ok",
          blocked: false,
          message: `تم جلب ومطابقة ${matches.length} فيديو من TikTok Display API.`,
          matches,
        };
      }
    } catch {
      // Fall through cleanly to public metadata check
    }
  }

  // Respectful public profile check (no anti-bot/CAPTCHA bypass; guides user to CSV drop if blocked)
  const cleanHandle = String(handle || "@.athar953").replace(/^@+/, "").trim() || ".athar953";
  try {
    const profileRes = await fetch(`https://www.tiktok.com/@${encodeURIComponent(cleanHandle)}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AtharStudioSync/1.0)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!profileRes.ok) {
      return {
        status: "blocked_by_tiktok",
        blocked: true,
        message: "تيك توك يحجب الجلب الآلي بدون توكن رسمي — أسقط ملف CSV الأسبوعي من TikTok Studio بالأسفل لتحديث جميع الحلقات دفعة واحدة.",
        matches: [],
      };
    }
    const html = await profileRes.text();
    const rehydMatch = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (!rehydMatch) {
      return {
        status: "blocked_by_tiktok",
        blocked: true,
        message: "صفحة تيك توك تتطلب تحقق متصفح — استخدم استيراد ملف CSV المجمّع (10 ثوانٍ لتحديث كل الفيديوهات).",
        matches: [],
      };
    }
    const parsed = JSON.parse(rehydMatch[1]);
    const itemMap = parsed?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct
      ? { single: parsed.__DEFAULT_SCOPE__["webapp.video-detail"].itemInfo.itemStruct }
      : parsed?.ItemModule || {};
    const items = Object.values(itemMap || {});
    if (!items.length) {
      return {
        status: "blocked_by_tiktok",
        blocked: true,
        message: "تيك توك يحجب عرض إحصاءات الملف العام آلياً — استورد ملف CSV الأسبوعي من TikTok Studio للتحديث الكامل.",
        matches: [],
      };
    }

    const matches = [];
    for (const item of items) {
      const desc = item?.desc || "";
      const hit = matchVideoToEpisode(desc, episodes);
      if (!hit) continue;
      const st = item?.stats || {};
      matches.push({
        episode_id: hit.episode.id,
        episode_title: hit.episode.title || desc,
        matched_video_title: desc.slice(0, 80),
        confidence: hit.confidence,
        platform: "tiktok",
        views: Number(st.playCount || 0),
        likes: Number(st.diggCount || 0),
        comments: Number(st.commentCount || 0),
        shares: Number(st.shareCount || 0),
        saves: Number(st.collectCount || 0),
        retention_notes: `مزامنة من الحساب العام @${cleanHandle}`,
      });
    }

    return {
      status: "ok",
      blocked: false,
      message: `تمت مطابقة ${matches.length} مقطع من @${cleanHandle}.`,
      matches,
    };
  } catch {
    return {
      status: "blocked_by_tiktok",
      blocked: true,
      message: "تعذّر الوصول المباشر إلى تيك توك — استخدم رفع ملف CSV المجمّع بالأسفل.",
      matches: [],
    };
  }
}

export async function onRequest(context) {
  try {
    return await handleAnalyticsSyncRequest(context);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : String(err || "Unexpected server error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}

async function handleAnalyticsSyncRequest(context) {
  const { request, env } = context;

  if (request.method === "GET") {
    const capabilities = {
      elevenlabs: Boolean(env && String(env.ELEVENLABS_API_KEY || "").trim()),
      elevenlabsVoiceId: Boolean(env && String(env.ELEVENLABS_VOICE_ID || "").trim()),
      gemini: Boolean(env && String(env.GEMINI_API_KEY || "").trim()),
      unsplash: Boolean(env && String(env.UNSPLASH_ACCESS_KEY || "").trim()),
      pixabay: Boolean(env && String(env.PIXABAY_API_KEY || "").trim()),
      pexels: Boolean(env && String(env.PEXELS_API_KEY || "").trim()),
      youtubeApiKey: Boolean(env && String(env.YOUTUBE_API_KEY || "").trim()),
      youtubeOAuth: Boolean(
        env &&
          String(env.YOUTUBE_CLIENT_ID || "").trim() &&
          String(env.YOUTUBE_CLIENT_SECRET || "").trim() &&
          String(env.YOUTUBE_REFRESH_TOKEN || "").trim(),
      ),
      tiktokToken: Boolean(env && String(env.TIKTOK_ACCESS_TOKEN || "").trim()),
    };
    return new Response(JSON.stringify({ ok: true, capabilities }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const handle = String(body.handle || "@.athar953").trim() || "@.athar953";
  const youtubeChannelId = String(body.youtubeChannelId || "").trim();
  const episodes = Array.isArray(body.episodes) ? body.episodes : [];

  const [yt, tt] = await Promise.all([
    syncYouTubeStats(env, handle, youtubeChannelId, episodes),
    syncTikTokStats(env, handle, episodes),
  ]);

  const matchedSnapshots = [...yt.matches, ...tt.matches];

  return new Response(
    JSON.stringify({
      ok: true,
      handle,
      matchedSnapshots,
      youtubeStatus: yt.status,
      youtubeMessage: yt.message,
      tiktokStatus: tt.status,
      tiktokBlocked: Boolean(tt.blocked),
      tiktokMessage: tt.message,
    }),
    { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
  );
}
