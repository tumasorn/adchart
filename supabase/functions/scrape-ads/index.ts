// Daily job: for every category, ask a search engine (Brave Search video API)
// for ads, keep the 10 with the most views, and replace that category's rows
// (old data overwritten). Results come from any site the engine indexes
// (YouTube, TikTok, Facebook, Vimeo, news sites...), not one platform.
// Triggered by pg_cron (see migrations/002_cron.sql) with header x-cron-secret.
import { admin, json } from "../_shared/util.ts";

const BRAVE = "https://api.search.brave.com/res/v1/videos/search";
const KEY = Deno.env.get("BRAVE_API_KEY") ?? "";
const YT_KEY = Deno.env.get("YOUTUBE_API_KEY") ?? "";

type Row = {
  rank: number; video_id: string; title: string; channel: string;
  thumbnail_url: string; url: string; view_count: number;
};

// clips ABOUT ads rather than ads themselves (how-to remove pop-ups, ad-vs-reality, reactions)
const NOT_AD = /วิธี|ลบโฆษณา|บล็อก|ปิดโฆษณา|เด้ง|ป๊อปอัพ|ไวรัส|vs\.?\s*ความเป็นจริง|เทคนิค|ทริค|reaction|รีแอค|ดูโฆษณา|ต่างชาติ|ฝรั่ง|บทความ|แนะนำ|รีวิว|review|meme|illegal|สเปค|สอน|บอกต่อ|highlight|championship|qualifier|grand ?final|tournament|esports?|🔴|livestream|ไลฟ์สด|ถ่ายทอดสด|unboxing|แกะกล่อง|gameplay|เบื้องหลัง|behind ?the ?scenes?|making ?of|^\s*\d+\s*(อันดับ|เกม|game)/i;

// "Official only": the channel name must contain a known brand (categories.brands, all rows
// unioned) and must not look like a fan / re-upload / news channel.
const NOT_OFFICIAL = /buzz|club|\bfans?\b|แฟน|tvc|โฆษณา|รวม|archive|retro|ย้อน|re-?upload|news|ข่าว|\btnn\b/i;
let OFFICIAL: RegExp | null = null;
const isOfficial = (channel: string) => !!OFFICIAL && OFFICIAL.test(channel) && !NOT_OFFICIAL.test(channel);

async function search(params: Record<string, string>) {
  const u = new URL(BRAVE);
  u.search = new URLSearchParams(params).toString();
  return fetch(u, { headers: { Accept: "application/json", "X-Subscription-Token": KEY } });
}

async function page(query: string, offset: number, freshness = ""): Promise<any[]> {
  const base: Record<string, string> = { q: query, count: "50", offset: String(offset) };
  if (freshness) base.freshness = freshness; // pd / pw / pm / py
  let r = await search({ ...base, safesearch: "strict", search_lang: "th", country: "ALL" });
  if (r.status === 422) r = await search(base); // unsupported lang/country → plain query
  if (!r.ok) throw new Error(`brave ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).results ?? [];
}

// `query` may hold several searches separated by ";" (max 4). Short brand searches
// find official channels best; results are merged, filtered, ranked.
// Current setup: 25 searches/day ≈ 750 requests/month (Brave free credit ≈ 1,000). Trending has no
// searches of its own (query ''); it ranks the ads already in the database (see rankTrending).
async function topTen(query: string, match: string | null, freshness = "", exclude: Set<string> = new Set()) {
  // category keyword check: the search engine pads weak matches with unrelated ads
  const fits = match ? new RegExp(match, "i") : null;
  const all: any[] = [];
  for (const q of query.split(";").map((s) => s.trim()).filter(Boolean).slice(0, 4)) {
    all.push(...(await page(q, 0, freshness)));
    await new Promise((ok) => setTimeout(ok, 1100)); // stay under 1 request/second
  }
  const pool = pick(all, fits, exclude).map(({ raw: _raw, ...x }) => x); // every official ad found (for trending)
  const top: Row[] = pool.slice(0, 10).map(({ published_at: _p, ...x }, i) => ({ ...x, rank: i + 1 }));
  return { top, pool };
}

// ---------- YouTube-only categories (categories.source = 'youtube') ----------
// Found AND counted by the YouTube Data API alone (no Brave): search.list (100 quota units per
// search, max 4/day = 400) ordered by view count in Thailand, then videos.list for live counts
// (1 unit per 50 videos). Results are shaped like Brave results so pick() filters them the same way.
async function ytSearch(query: string): Promise<any[]> {
  const ids: string[] = [];
  for (const q of query.split(";").map((s) => s.trim()).filter(Boolean).slice(0, 4)) {
    const u = new URL("https://www.googleapis.com/youtube/v3/search");
    u.search = new URLSearchParams({ part: "snippet", q, type: "video", regionCode: "TH", relevanceLanguage: "th",
      order: "viewCount", maxResults: "50", safeSearch: "strict", key: YT_KEY }).toString();
    const r = await fetch(u);
    if (!r.ok) throw new Error(`youtube search ${r.status}: ${(await r.text()).slice(0, 200)}`);
    for (const it of (await r.json()).items ?? []) if (it.id?.videoId) ids.push(it.id.videoId);
  }
  const uniq = [...new Set(ids)], out: any[] = [];
  for (let i = 0; i < uniq.length; i += 50) {
    const u = new URL("https://www.googleapis.com/youtube/v3/videos");
    u.search = new URLSearchParams({ part: "snippet,statistics", id: uniq.slice(i, i + 50).join(","), key: YT_KEY }).toString();
    const r = await fetch(u);
    if (!r.ok) throw new Error(`youtube ${r.status}: ${(await r.text()).slice(0, 200)}`);
    for (const v of (await r.json()).items ?? []) {
      const th = v.snippet?.thumbnails ?? {};
      out.push({
        url: `https://www.youtube.com/watch?v=${v.id}`, title: v.snippet?.title ?? "",
        video: { creator: v.snippet?.channelTitle ?? "", views: Number(v.statistics?.viewCount ?? 0) },
        thumbnail: { src: (th.high ?? th.medium ?? th.default)?.url ?? "" }, page_age: v.snippet?.publishedAt,
      });
    }
  }
  return out;
}

// categories.min_views drops clips almost nobody watched; categories.max_per_channel stops one brand
// from filling a list. If the capped list has fewer than 10, the best of the remaining ads fill it up.
function topRows(pool: any[], minViews = 0, maxPerChannel: number | null = null): Row[] {
  const ok = pool.filter((x) => x.view_count >= minViews);
  const perChannel = new Map<string, number>(), first: any[] = [], extra: any[] = [];
  for (const x of ok) { // pool is sorted by views, so each channel keeps its most-viewed ads
    const n = perChannel.get(x.channel) ?? 0;
    perChannel.set(x.channel, n + 1);
    (maxPerChannel && n >= maxPerChannel ? extra : first).push(x);
  }
  return [...first, ...extra].slice(0, 10).sort((a, b) => b.view_count - a.view_count)
    .map(({ published_at: _p, ...x }, i) => ({ ...x, rank: i + 1 }));
}

async function ytTopTen(query: string, match: string | null, exclude: Set<string> = new Set(),
  minViews = 0, maxPerChannel: number | null = null) {
  if (!YT_KEY) throw new Error("YOUTUBE_API_KEY secret not set");
  const pool = pick(await ytSearch(query), match ? new RegExp(match, "i") : null, exclude).map(({ raw: _raw, ...x }) => x);
  return { top: topRows(pool, minViews, maxPerChannel), pool };
}

// ---------- trending ("มาแรง"): views gained per day ----------
const TRENDING = "trending";
// the general "ads on YouTube" category is a different view of the same ads, so it neither skips ads
// shown elsewhere nor takes ads away from theme categories
const GENERAL = "youtube";
// theme categories have no brand list of their own (e.g. โฆษณาซึ้ง)
const isTheme = (c: any) => !c.brands && c.id !== TRENDING && c.id !== GENERAL;
const CAT_COLS = "id, query, match, brands, source, min_views, max_per_channel";
const bangkokDay = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);

async function allRows(q: () => any) { // PostgREST returns at most 1000 rows per call
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

// Trending = ads already in our database (the 7 categories' current rankings), ranked by how many
// views they gained per day. Brave's search index doesn't refresh view counts (0 of 99 changed in
// 2 days), so live counts for these ads come from the YouTube Data API (videos.list: 1 quota unit per
// 50 videos ≈ 2 units/day of the free 10,000). Gains only ever compare YouTube count with YouTube count.

function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1).split("/")[0] || null;
    if (u.hostname.endsWith("youtube.com")) {
      return u.searchParams.get("v") ?? u.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1] ?? null;
    }
  } catch { /* not a URL */ }
  return null;
}

// ads currently shown in the normal categories (each category's latest scrape), one row per video
async function databaseAds(db: ReturnType<typeof admin>) {
  const { data, error } = await db.from("ads")
    .select("category_id, video_id, title, channel, thumbnail_url, url, view_count, scraped_at")
    .neq("category_id", TRENDING);
  if (error) throw error;
  const latest = new Map<string, string>();
  for (const a of data ?? []) if ((latest.get(a.category_id) ?? "") < a.scraped_at) latest.set(a.category_id, a.scraped_at);
  const byVideo = new Map<string, any>();
  for (const a of data ?? []) {
    if (Date.parse(latest.get(a.category_id)!) - Date.parse(a.scraped_at) < 60_000) byVideo.set(a.video_id, a);
  }
  return [...byVideo.values()];
}

// videos currently ranked in any OTHER normal category (every row, not one-per-video: an ad that sits
// in two categories must still count as "shown elsewhere")
async function shownElsewhere(db: ReturnType<typeof admin>, catId: string, ignore: string[] = []) {
  const { data, error } = await db.from("ads").select("category_id, url, scraped_at")
    .not("category_id", "in", `(${[TRENDING, catId, ...ignore].join(",")})`);
  if (error) throw error;
  const latest = new Map<string, string>();
  for (const a of data ?? []) if ((latest.get(a.category_id) ?? "") < a.scraped_at) latest.set(a.category_id, a.scraped_at);
  return new Set((data ?? [])
    .filter((a) => Date.parse(latest.get(a.category_id)!) - Date.parse(a.scraped_at) < 60_000)
    .map((a) => videoKey(a.url)));
}

// live view counts for the database ads -> today's snapshot (source 'youtube') + fresh counts on the site
async function refreshFromYouTube(db: ReturnType<typeof admin>, ads: any[]) {
  if (!YT_KEY) return "skipped: YOUTUBE_API_KEY secret not set";
  const byYt = new Map<string, any[]>(); // the same video can sit in the DB under two link variants
  for (const a of ads) { const id = youtubeId(a.url); if (id) byYt.set(id, [...(byYt.get(id) ?? []), a]); }
  const ids = [...byYt.keys()], today = bangkokDay(), now = new Date().toISOString();
  let done = 0, braveWon = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const u = new URL("https://www.googleapis.com/youtube/v3/videos");
    u.search = new URLSearchParams({ part: "statistics", id: ids.slice(i, i + 50).join(","), key: YT_KEY }).toString();
    const r = await fetch(u);
    if (!r.ok) throw new Error(`youtube ${r.status}: ${(await r.text()).slice(0, 200)}`);
    for (const item of (await r.json()).items ?? []) {
      const views = Number(item.statistics?.viewCount);
      if (!Number.isFinite(views)) continue;
      for (const a of byYt.get(item.id) ?? []) {
        const { error } = await db.from("view_snapshots").upsert({
          video_id: a.video_id, day: today, view_count: views, title: a.title, channel: a.channel,
          thumbnail_url: a.thumbnail_url, url: a.url, source: "youtube", taken_at: now,
        }, { onConflict: "video_id,day" });
        if (error) throw error;
        // shown count: YouTube (Google API) is the primary source; if Brave reported a higher number
        // for this ad, show the higher one. (The snapshot above keeps the pure YouTube number, so
        // trending gains always compare YouTube with YouTube.)
        const brave = Number(a.view_count) || 0;
        const shown = Math.max(views, brave);
        if (shown > views) braveWon++;
        await db.from("ads").update({ view_count: shown }).eq("video_id", a.video_id);
        done++;
      }
    }
  }
  const notYt = ads.filter((a) => !youtubeId(a.url)).length;
  return `${done}/${ads.length} database ads refreshed from YouTube (${ids.length} videos${notYt ? `, ${notYt} not on YouTube` : ""}); ` +
    `higher count: YouTube ${done - braveWon}, Brave ${braveWon}`;
}

// categories were ordered by Brave's (stale) counts; after the live refresh, re-order each
// category by its live view counts so "ranked by views" stays true
async function rerankByLiveViews(db: ReturnType<typeof admin>) {
  const { data, error } = await db.from("ads")
    .select("category_id, rank, video_id, title, channel, thumbnail_url, url, view_count, scraped_at")
    .neq("category_id", TRENDING);
  if (error) throw error;
  const latest = new Map<string, string>();
  for (const a of data ?? []) if ((latest.get(a.category_id) ?? "") < a.scraped_at) latest.set(a.category_id, a.scraped_at);
  const byCat = new Map<string, any[]>();
  for (const a of data ?? []) {
    if (Date.parse(latest.get(a.category_id)!) - Date.parse(a.scraped_at) >= 60_000) continue; // leftover rows
    byCat.set(a.category_id, [...(byCat.get(a.category_id) ?? []), a]);
  }
  let moved = 0;
  for (const [cat, rows] of byCat) {
    const sorted = [...rows].sort((a, b) => b.view_count - a.view_count);
    if (sorted.every((a, i) => a.rank === i + 1)) continue;
    moved++;
    const { error: e } = await db.rpc("replace_category_ads", {
      p_category: cat,
      p_rows: sorted.map(({ category_id: _c, scraped_at: _s, ...a }, i) => ({ ...a, rank: i + 1 })),
    });
    if (e) throw e;
  }
  return moved;
}

async function rankTrending(db: ReturnType<typeof admin>, ads: any[]) {
  const today = bangkokDay(), since = bangkokDay(-8);
  // match by YouTube video id, not stored link (the same video may have been saved under two links)
  const inDb = new Set(ads.map((a) => videoKey(a.url)));
  const snaps = (await allRows(() => db.from("view_snapshots")
    .select("video_id, day, view_count, title, channel, thumbnail_url, url, taken_at, source")
    .eq("source", "youtube").gte("day", since).order("day", { ascending: false })))
    .filter((s) => inDb.has(videoKey(s.url)));
  const todayRows = snaps.filter((s) => s.day === today);
  const prevById = new Map<string, any>(); // latest earlier YouTube snapshot per video (rows are newest first)
  for (const s of snaps) if (s.day < today && !prevById.has(videoKey(s.url))) prevById.set(videoKey(s.url), s);

  const scored = todayRows.map((s) => {
    const prev = prevById.get(videoKey(s.url));
    if (!prev) return { s, gain: 0 }; // needs two YouTube readings
    // real elapsed time between the two readings (at least 6 hours, so tiny gaps don't blow up)
    const days = Math.max(0.25, (Date.parse(s.taken_at) - Date.parse(prev.taken_at)) / 864e5);
    return { s, gain: Math.round((s.view_count - prev.view_count) / days) };
  }).filter((x) => x.gain > 0).sort((a, b) => b.gain - a.gain);
  const seenVideo = new Set<string>(); // one entry per YouTube video, even if stored under two links
  const top = scored.filter(({ s }) => !seenVideo.has(videoKey(s.url)) && !!seenVideo.add(videoKey(s.url))).slice(0, 10);

  const rows = top.map(({ s, gain }, i) => ({
    rank: i + 1, video_id: s.video_id, title: s.title, channel: s.channel,
    thumbnail_url: s.thumbnail_url, url: s.url, view_count: s.view_count, daily_gain: gain,
  }));
  const { error } = await db.rpc("replace_category_ads", { p_category: "trending", p_rows: rows });
  if (error) throw error;
  await db.from("view_snapshots").delete().lt("day", bangkokDay(-14)); // keep 2 weeks of history
  return rows.length;
}

// one standard link per YouTube video (youtube.com / www / m. / youtu.be all become the same),
// so the same clip can't be listed twice
const canonicalUrl = (url: string) => {
  const id = youtubeId(url);
  return id ? `https://www.youtube.com/watch?v=${id}` : url;
};
const videoKey = (url: string) => youtubeId(url) ?? url;

function pick(results: any[], fits: RegExp | null, exclude: Set<string> = new Set()) {
  const seen = new Set<string>(exclude);
  return results
    .map((x) => ({ ...x, url: canonicalUrl(String(x.url ?? "")) }))
    .map((x) => ({
      video_id: x.url,
      // drop the " - YouTube" / " | TikTok" style suffix search engines append
      title: String(x.title ?? "").replace(/\s*[-|–]\s*(YouTube|TikTok|Facebook|Vimeo|Dailymotion)\s*$/i, "").trim(),
      channel: x.video?.creator ?? x.video?.publisher ?? x.meta_url?.hostname ?? "",
      thumbnail_url: x.thumbnail?.src ?? x.thumbnail?.original ?? "",
      url: x.url,
      view_count: Number(x.video?.views ?? 0),
      published_at: typeof x.page_age === "string" && !isNaN(Date.parse(x.page_age)) ? x.page_age : null,
      raw: x,
    }))
    .filter((x) => /^https:\/\//.test(x.url) && x.view_count > 0 && x.thumbnail_url && !NOT_AD.test(x.title) &&
      (!fits || fits.test(`${x.title} ${x.channel}`)) && isOfficial(x.channel) &&
      !seen.has(videoKey(x.url)) && !!seen.add(videoKey(x.url)))
    .sort((a, b) => b.view_count - a.view_count);
}

// Tuning helper: per search, how many results came back and why each was dropped. Writes nothing.
// `set` tries unsaved settings: {"query","source","match","brands","min_views","max_per_channel"}
async function dryRun(db: ReturnType<typeof admin>, id: string, set: Record<string, any>) {
  const { data: all } = await db.from("categories").select(CAT_COLS);
  const cat: any = (all ?? []).find((c: any) => c.id === id);
  if (!cat) return json({ error: "no such category" }, 404);
  for (const k of ["query", "source", "match", "brands", "min_views", "max_per_channel"]) if (k in set) cat[k] = set[k];
  OFFICIAL = new RegExp((all ?? []).map((c: any) => c.brands).filter(Boolean).join("|"), "i");
  const fits = cat.match ? new RegExp(cat.match, "i") : null;
  const out: unknown[] = [], found: any[] = [];
  for (const q of cat.query.split(";").map((s: string) => s.trim()).filter(Boolean).slice(0, 4)) {
    const res = cat.source === "youtube" ? await ytSearch(q) : await page(q, 0, id === TRENDING ? "pm" : "");
    found.push(...res);
    const kept: string[] = [], dropped: Record<string, string[]> = {};
    for (const x of res) {
      const title = String(x.title ?? "").replace(/\s*[-|–]\s*(YouTube|TikTok|Facebook|Vimeo|Dailymotion)\s*$/i, "").trim();
      const channel = x.video?.creator ?? x.video?.publisher ?? x.meta_url?.hostname ?? "";
      const views = Number(x.video?.views ?? 0);
      const why = !views ? "no_views" : NOT_AD.test(title) ? "not_ad" : fits && !fits.test(`${title} ${channel}`) ? "off_category"
        : !isOfficial(channel) ? "not_official" : "";
      const line = `${channel} | ${views} | ${String(x.page_age ?? "").slice(0, 10)} | ${title.slice(0, 50)}`;
      if (why) (dropped[why] ??= []).push(line); else kept.push(line);
    }
    out.push({ q, results: res.length, kept, dropped: Object.fromEntries(Object.entries(dropped).map(([k, v]) => [k, v.slice(0, 12)])) });
    await new Promise((ok) => setTimeout(ok, 1100));
  }
  const exclude = isTheme(cat) ? await shownElsewhere(db, id, [GENERAL]) : new Set<string>();
  const top = topRows(pick(found, fits, exclude), cat.min_views ?? 0, cat.max_per_channel)
    .map((x) => `${x.rank} | ${x.channel} | ${x.view_count} | ${x.title.slice(0, 80)} | ${x.url.slice(-11)}`);
  return json({ dry: true, id, top, out });
}

Deno.serve(async (req) => {
  const db = admin();
  // shared secret lives in public.app_secrets (RLS on, no policies -> only service role can read)
  const { data: sec } = await db.from("app_secrets").select("value").eq("name", "cron").single();
  const got = req.headers.get("x-cron-secret");
  if (!sec?.value || !got || got !== sec.value) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!KEY) return json({ error: "BRAVE_API_KEY secret is not set" }, 500);

  // optional body:
  //   {"only":"game"}                         re-scrape one category
  //   {"only":"food","dry":true,"query":"…"}  try settings for one category: report the resulting top 10, save nothing
  const body = await req.json().catch(() => ({}));
  const only = typeof body?.only === "string" ? body.only : "";
  if (only && body?.dry) return dryRun(db, only, body);
  const { data: all, error } = await db.from("categories").select(CAT_COLS);
  if (error) return json({ error: error.message }, 500);
  const brandList = (all ?? []).map((c) => c.brands).filter(Boolean).join("|");
  if (!brandList) return json({ error: "no brands configured in categories.brands" }, 500);
  OFFICIAL = new RegExp(brandList, "i");
  // theme categories (no brand list of their own, e.g. โฆษณาซึ้ง) run last and skip ads that
  // another category already shows, so the same ad isn't listed in two categories
  const cats = (only ? (all ?? []).filter((c) => c.id === only) : [...(all ?? [])])
    .sort((a, b) => Number(isTheme(a)) - Number(isTheme(b)));

  const report: Record<string, string | number> = {};
  const today = bangkokDay();
  for (const c of cats ?? []) {
    if (!c.query?.trim()) continue;
    try {
      // trending's own searches (if any) look at the past month only; they just feed the snapshot pool
      const isTrend = c.id === TRENDING;
      const exclude = isTheme(c) ? await shownElsewhere(db, c.id, [GENERAL]) : new Set<string>();
      const { top, pool } = c.source === "youtube"
        ? await ytTopTen(c.query, c.match, exclude, c.min_views, c.max_per_channel)
        : await topTen(c.query, c.match, isTrend ? "pm" : "", exclude);
      if (!isTrend) {
        const { error: e } = await db.rpc("replace_category_ads", { p_category: c.id, p_rows: top });
        if (e) throw e;
      }
      // today's view count for every official ad found -> history for "มาแรง"
      const { error: se } = await db.from("view_snapshots").upsert(
        pool.map((x) => ({ video_id: x.video_id, day: today, view_count: x.view_count, title: x.title,
          channel: x.channel, thumbnail_url: x.thumbnail_url, url: x.url, published_at: x.published_at,
          source: c.source === "youtube" ? "youtube" : "brave", taken_at: new Date().toISOString() })), // youtube refresh below overwrites DB ads
        { onConflict: "video_id,day" },
      );
      const n = isTrend ? `${pool.length} new ads found` : top.length;
      report[c.id] = se ? `${n} (snapshot error: ${se.message})` : n;
    } catch (e) {
      report[c.id] = `error: ${(e as Error).message}`; // other categories keep going; old data kept
    }
  }
  if (!only || only === TRENDING) {
    try {
      const ads = await databaseAds(db);
      try {
        report.live_counts = await refreshFromYouTube(db, ads);
        if (YT_KEY) report.categories_reordered = await rerankByLiveViews(db);
      } catch (e) { report.live_counts = `error: ${(e as Error).message}`; } // trending still ranks what it has
      report.trending_ranked = await rankTrending(db, ads);
    } catch (e) { report.trending_ranked = `error: ${(e as Error).message}`; }
  }
  return json({ ok: true, report, at: new Date().toISOString() });
});
