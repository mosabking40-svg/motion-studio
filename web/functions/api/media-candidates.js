import {
  analyzeHexMood,
  findBlockedTerm,
  lookupWikimediaArchivalPerson,
  sanitizeConcreteImageQuery,
} from "../_shared/visual-media-helpers.js";

const USER_AGENT = "AtharDocumentaryStudio/2.0 (https://github.com/mosabking40-svg/motion-studio; web-media-picker)";
const WIKI_BLOCKLIST =
  /\b(car|minivan|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|logo|flag|screenshot|map_of|blank_map|coat_of_arms|signature|autograph|diagram|chart|icon|qr_code|barcode|cannon|cannons|artillery|warship|battleship|frigate|destroyer|tank|missile|weapon|rifle|microscope|microscopic|bacteria|virus|cell|cells|cellular|histology|chromosome|mitosis|amoeba|cabin|shack|shed|barn|hut|cottage|ruins|cemetery|brick_wall|wooden_fence|wire_fence|insect|spider|mushroom)\b/i;

function upgradeGoogleBooksUrl(url) {
  let out = String(url || "").trim().replace(/^http:\/\//, "https://");
  out = out.replace(/([?&])edge=curl(&|$)/, (_, sep, end) => (end === "&" ? sep : ""));
  out = out.replace(/[?&]+$/, "");
  if (out.includes("zoom=")) {
    out = out.replace(/zoom=\d+/, "zoom=2");
  } else if (out.includes("books.google")) {
    out += (out.includes("?") ? "&" : "?") + "zoom=2";
  }
  return out;
}

async function fetchJsonSafe(url, headers = {}) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function searchBookCoverCandidates({ bookTitleAr, bookTitleEn, authorEn, query }) {
  const candidates = [];
  const seen = new Set();
  const add = (url, source, title) => {
    const clean = String(url || "").trim();
    if (!clean || !clean.startsWith("http") || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ url: clean, thumbUrl: clean, source, title: title || "" });
  };

  // 1. Google Books (Arabic title first, then custom/English fallback)
  const gbQueries = [];
  if (query) gbQueries.push(query);
  if (bookTitleAr) gbQueries.push(`intitle:"${bookTitleAr}"`);
  if (bookTitleEn && authorEn) gbQueries.push(`intitle:"${bookTitleEn}" inauthor:"${authorEn}"`);
  else if (bookTitleEn) gbQueries.push(`intitle:"${bookTitleEn}"`);

  for (const q of gbQueries.slice(0, 3)) {
    const data = await fetchJsonSafe(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=6&printType=books`,
    );
    for (const item of data?.items || []) {
      const info = item?.volumeInfo || {};
      const links = info.imageLinks || {};
      const rawUrl = links.extraLarge || links.large || links.medium || links.thumbnail || links.smallThumbnail;
      if (rawUrl) {
        add(upgradeGoogleBooksUrl(rawUrl), "google-books", info.title || bookTitleAr || bookTitleEn);
      }
    }
  }

  // 2. Open Library
  const olParams = new URLSearchParams();
  if (bookTitleEn) olParams.set("title", bookTitleEn);
  else if (query || bookTitleAr) olParams.set("q", query || bookTitleAr);
  if (authorEn) olParams.set("author", authorEn);
  olParams.set("limit", "6");
  const olData = await fetchJsonSafe(`https://openlibrary.org/search.json?${olParams.toString()}`);
  for (const doc of olData?.docs || []) {
    if (doc.cover_i) {
      add(`https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg?default=false`, "open-library", doc.title || "");
    }
  }

  // 3. Wikimedia Commons fallback
  const wmQ = `${bookTitleEn || query || bookTitleAr} book cover`.trim();
  if (wmQ) {
    const wmData = await fetchJsonSafe(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(wmQ)}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=900&format=json`,
    );
    const pages = Object.values(wmData?.query?.pages || {});
    for (const page of pages) {
      const info = page?.imageinfo?.[0];
      if (!info || !/^image\/(jpeg|png|webp)$/.test(String(info.mime || ""))) continue;
      if ((info.width || 0) >= 220 && !WIKI_BLOCKLIST.test(page.title || "")) {
        add(info.thumburl || info.url, "wikimedia-commons", String(page.title || "").replace(/^File:/, ""));
      }
    }
  }

  return candidates;
}

async function searchSceneImageCandidates(
  query,
  {
    unsplashKey,
    pixabayKey,
    pexelsKey,
    platform,
    visualMode = "photo",
    entityName = "",
    episodeVisualWorld = {},
  },
) {
  const forbiddenMotifs = Array.isArray(episodeVisualWorld?.forbidden_motifs)
    ? episodeVisualWorld.forbidden_motifs
    : [];
  const rawQuery = visualMode === "archival_person" && entityName ? entityName : query;
  const cleanQ = sanitizeConcreteImageQuery(rawQuery, episodeVisualWorld);
  if (!cleanQ) return [];

  const isLandscape = String(platform || "tiktok").toLowerCase() === "youtube";
  const unsplashOrient = isLandscape ? "landscape" : "portrait";
  const pixabayOrient = isLandscape ? "horizontal" : "vertical";

  const buckets = {
    archival: [],
    unsplash: [],
    pixabay: [],
    pexels: [],
    openverse: [],
    wikimedia: [],
  };
  const seen = new Set();

  const pushTo = (list, url, thumbUrl, source, title, extra = {}) => {
    const clean = String(url || "").trim();
    if (!clean || !clean.startsWith("http") || seen.has(clean)) return;
    if (WIKI_BLOCKLIST.test(`${title || ""} ${clean}`)) return;
    if (findBlockedTerm(title || "", forbiddenMotifs)) return;
    seen.add(clean);
    list.push({ url: clean, thumbUrl: thumbUrl || clean, source, title: title || "", ...extra });
  };

  if (visualMode === "archival_person") {
    const wikiRes = await lookupWikimediaArchivalPerson(entityName || cleanQ, {
      forbiddenMotifs,
    });
    if (wikiRes.ok) {
      for (const cand of wikiRes.candidates) {
        pushTo(buckets.archival, cand.fullUrl, cand.thumbUrl, "wikimedia-commons", cand.title, {
          id: cand.id,
          focalPoint: { x: 50, y: 22 },
        });
      }
    }
  }

  const tasks = [];

  // 1. Primary: Unsplash HD Photos (portrait for 9:16, landscape for 16:9, per_page=8 + 0ms hex mood gate)
  if (unsplashKey) {
    tasks.push(
      fetchJsonSafe(
        `https://api.unsplash.com/search/photos?query=${encodeURIComponent(cleanQ)}&orientation=${unsplashOrient}&content_filter=high&per_page=8&client_id=${encodeURIComponent(unsplashKey)}`,
      ).then((d) => {
        for (const item of d?.results || []) {
          if (item?.width && item.width < 1080) continue;
          const mood = analyzeHexMood(item?.color || "");
          if (mood.rejected) continue;
          const desc = `${item?.alt_description || ""} ${item?.description || ""} ${item?.slug || ""}`.trim() || cleanQ;
          const rawUrl = String(item?.urls?.raw || "").trim();
          const tw = isLandscape ? 1920 : 1080;
          const th = isLandscape ? 1080 : 1350;
          const smartUrl = rawUrl
            ? `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}w=${tw}&h=${th}&fit=crop&crop=faces,focalpoint,entropy&auto=format&q=85`
            : item?.urls?.regular || item?.urls?.full;
          pushTo(
            buckets.unsplash,
            smartUrl,
            item?.urls?.small || smartUrl,
            "unsplash",
            desc,
            { id: `unsplash:${item.id}`, color: item?.color || "" },
          );
        }
      }),
    );
  }

  // 2. Fallback HD: Pixabay (min_width=900, safesearch=true, largeImageURL)
  if (pixabayKey) {
    tasks.push(
      fetchJsonSafe(
        `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(cleanQ)}&image_type=photo&safesearch=true&min_width=900&orientation=${pixabayOrient}&per_page=8`,
      ).then((d) => {
        for (const hit of d?.hits || []) {
          if (hit?.imageWidth && hit.imageWidth < 900) continue;
          pushTo(
            buckets.pixabay,
            hit?.largeImageURL || hit?.fullHDURL,
            hit?.webformatURL || hit?.largeImageURL,
            "pixabay",
            hit?.tags || cleanQ,
          );
        }
      }),
    );
  }

  // 3. Optional Pexels (if configured & active)
  if (pexelsKey) {
    tasks.push(
      fetchJsonSafe(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(cleanQ)}&per_page=8`,
        { Authorization: pexelsKey },
      ).then((d) => {
        for (const p of d?.photos || []) {
          if (p?.width && p.width < 900) continue;
          pushTo(buckets.pexels, p?.src?.large2x || p?.src?.large, p?.src?.medium || p?.src?.large, "pexels", p?.alt || cleanQ);
        }
      }),
    );
  }

  // 4. Openverse curated photographs
  tasks.push(
    fetchJsonSafe(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(cleanQ)}&category=photograph&page_size=8`,
    ).then((d) => {
      for (const item of d?.results || []) {
        if (item?.width && item.width < 500) continue;
        pushTo(buckets.openverse, item?.url || item?.thumbnail, item?.thumbnail || item?.url, "openverse", item?.title || cleanQ);
      }
    }),
  );

  // 5. Filtered Wikimedia Commons archival fallback
  tasks.push(
    fetchJsonSafe(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQ)}&gsrlimit=8&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1000&format=json`,
    ).then((d) => {
      const pages = Object.values(d?.query?.pages || {}).sort((a, b) => (a.index || 999) - (b.index || 999));
      for (const page of pages) {
        const title = String(page?.title || "");
        if (WIKI_BLOCKLIST.test(title)) continue;
        const info = page?.imageinfo?.[0];
        if (!info || !/^image\/(jpeg|png|webp)$/.test(String(info.mime || ""))) continue;
        if (info.width && info.width < 500) continue;
        pushTo(buckets.wikimedia, info.thumburl || info.url, info.thumburl || info.url, "wikimedia-commons", title.replace(/^File:/, ""));
      }
    }),
  );

  await Promise.all(tasks);
  return [
    ...buckets.archival,
    ...buckets.unsplash,
    ...buckets.pixabay,
    ...buckets.pexels,
    ...buckets.openverse,
    ...buckets.wikimedia,
  ];
}

export async function onRequest(context) {
  try {
    return await handleMediaCandidatesRequest(context);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        candidates: [],
        error: err instanceof Error ? err.message : String(err || "Unexpected server error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}

async function handleMediaCandidatesRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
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

  const mode = body.mode === "book" ? "book" : "scene";
  const excludeSet = new Set((Array.isArray(body.excludeUrls) ? body.excludeUrls : []).map((u) => String(u).trim()));
  const unsplashKey = String((env && env.UNSPLASH_ACCESS_KEY) || "").trim();
  const pixabayKey = String((env && env.PIXABAY_API_KEY) || "").trim();
  const pexelsKey = String((env && env.PEXELS_API_KEY) || "").trim();
  const platform = body.platform === "youtube" ? "youtube" : "tiktok";

  const rawCandidates =
    mode === "book"
      ? await searchBookCoverCandidates({
          bookTitleAr: String(body.bookTitleAr || ""),
          bookTitleEn: String(body.bookTitleEn || ""),
          authorEn: String(body.authorEn || ""),
          query: String(body.query || ""),
        })
      : await searchSceneImageCandidates(String(body.query || ""), {
          unsplashKey,
          pixabayKey,
          pexelsKey,
          platform,
          visualMode: String(body.visualMode || body.visual_mode || "photo"),
          entityName: String(body.entityName || body.entity_name || ""),
          episodeVisualWorld:
            body.episodeVisualWorld && typeof body.episodeVisualWorld === "object"
              ? body.episodeVisualWorld
              : {},
        });

  const filtered = rawCandidates.filter((c) => !excludeSet.has(c.url));
  const candidates = (filtered.length > 0 ? filtered : rawCandidates).slice(0, 12);

  return new Response(JSON.stringify({ ok: true, candidates }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
