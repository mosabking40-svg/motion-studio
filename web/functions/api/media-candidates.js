const USER_AGENT = "AtharDocumentaryStudio/2.0 (https://github.com/mosabking40-svg/motion-studio; web-media-picker)";
const WIKI_BLOCKLIST = /\b(car|minivan|toyota|ford|truck|van|vehicle|tombstone|epitaph|grave|logo|flag|screenshot|map_of|blank_map|coat_of_arms|signature|autograph|diagram|chart|icon|qr_code|barcode)\b/i;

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

async function searchSceneImageCandidates(query, pexelsKey) {
  const candidates = [];
  const seen = new Set();
  const add = (url, thumbUrl, source, title) => {
    const clean = String(url || "").trim();
    if (!clean || !clean.startsWith("http") || seen.has(clean)) return;
    seen.add(clean);
    candidates.push({ url: clean, thumbUrl: thumbUrl || clean, source, title: title || "" });
  };

  const cleanQ = String(query || "").trim();
  if (!cleanQ) return candidates;

  const isModern = /\b(modern|office|smartphone|desk|city|street|coffee|laptop|workspace|crowd|commute|meeting|silhouette|clock|night)\b/i.test(cleanQ);
  const queries = [];

  if (pexelsKey && isModern) {
    queries.push(
      fetchJsonSafe(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(cleanQ)}&per_page=8`,
        { Authorization: pexelsKey },
      ).then((d) => {
        for (const p of d?.photos || []) {
          add(p?.src?.large2x || p?.src?.large, p?.src?.medium || p?.src?.large, "pexels", p?.alt || cleanQ);
        }
      }),
    );
  }

  queries.push(
    fetchJsonSafe(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(cleanQ)}&gsrlimit=10&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1000&format=json`,
    ).then((d) => {
      const pages = Object.values(d?.query?.pages || {}).sort((a, b) => (a.index || 999) - (b.index || 999));
      for (const page of pages) {
        const title = String(page?.title || "");
        if (WIKI_BLOCKLIST.test(title)) continue;
        const info = page?.imageinfo?.[0];
        if (!info || !/^image\/(jpeg|png|webp)$/.test(String(info.mime || ""))) continue;
        if (info.width && info.width < 220) continue;
        add(info.thumburl || info.url, info.thumburl || info.url, "wikimedia-commons", title.replace(/^File:/, ""));
      }
    }),
  );

  queries.push(
    fetchJsonSafe(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(cleanQ)}&page_size=10`,
    ).then((d) => {
      for (const item of d?.results || []) {
        if (item?.width && item.width < 220) continue;
        add(item?.url || item?.thumbnail, item?.thumbnail || item?.url, "openverse", item?.title || cleanQ);
      }
    }),
  );

  await Promise.all(queries);
  return candidates;
}

export async function onRequest(context) {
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
  const pexelsKey = String((env && env.PEXELS_API_KEY) || "").trim();

  const rawCandidates =
    mode === "book"
      ? await searchBookCoverCandidates({
          bookTitleAr: String(body.bookTitleAr || ""),
          bookTitleEn: String(body.bookTitleEn || ""),
          authorEn: String(body.authorEn || ""),
          query: String(body.query || ""),
        })
      : await searchSceneImageCandidates(String(body.query || ""), pexelsKey);

  const filtered = rawCandidates.filter((c) => !excludeSet.has(c.url));
  const candidates = (filtered.length > 0 ? filtered : rawCandidates).slice(0, 12);

  return new Response(JSON.stringify({ ok: true, candidates }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
