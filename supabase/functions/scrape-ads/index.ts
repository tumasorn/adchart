// Daily job: for every category, find ads (YouTube search, or Brave Search for categories with
// source 'brave'), read each YouTube video's current data from the YouTube Data API, keep the 20 with
// the most views, and replace that category's rows.
// YouTube API policy (developers.google.com/youtube/terms/developer-policies): view counts of YouTube
// videos are shown exactly as the API returns them, no metrics are calculated from them, and nothing
// is stored longer than 30 days without a refresh.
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

async function page(query: string, offset: number): Promise<any[]> {
  const base: Record<string, string> = { q: query, count: "50", offset: String(offset) };
  let r = await search({ ...base, safesearch: "strict", search_lang: "th", country: "ALL" });
  if (r.status === 422) r = await search(base); // unsupported lang/country → plain query
  if (!r.ok) throw new Error(`brave ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).results ?? [];
}

// `query` may hold several searches separated by ";" (max 4). Short brand searches find official
// channels best; results are merged, filtered, ranked.
const queries = (query: string) => query.split(";").map((s) => s.trim()).filter(Boolean).slice(0, 4);

// Brave finds the ads (15 searches/day = ~450 requests/month of ~1,000 free). Its view counts are
// stale, so every YouTube video gets its title, channel, picture and views from the YouTube API;
// videos YouTube no longer returns (deleted, private) are dropped. Clips on other sites keep Brave's data.
async function braveSearch(query: string): Promise<any[]> {
  const all: any[] = [];
  for (const q of queries(query)) {
    all.push(...(await page(q, 0)));
    await new Promise((ok) => setTimeout(ok, 1100)); // stay under 1 request/second
  }
  const ids = all.map((x) => youtubeId(String(x.url ?? ""))).filter((x): x is string => !!x);
  return [...await ytVideos(ids), ...all.filter((x) => !youtubeId(String(x.url ?? "")))];
}

// current data of these videos (videos.list: 1 quota unit per 50 videos), shaped like Brave results
// so pick() filters both the same way
async function ytVideos(ids: string[]): Promise<any[]> {
  if (!YT_KEY) throw new Error("YOUTUBE_API_KEY secret not set");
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

// categories.source = 'youtube': search.list (100 quota units per search) ordered by view count in
// Thailand. maxAgeDays (categories.max_age_days) keeps only recently published videos.
async function ytSearch(query: string, maxAgeDays: number | null = null): Promise<any[]> {
  if (!YT_KEY) throw new Error("YOUTUBE_API_KEY secret not set");
  const ids: string[] = [];
  for (const q of queries(query)) {
    const u = new URL("https://www.googleapis.com/youtube/v3/search");
    u.search = new URLSearchParams({ part: "snippet", q, type: "video", regionCode: "TH", relevanceLanguage: "th",
      order: "viewCount", maxResults: "50", safeSearch: "strict", key: YT_KEY,
      ...(maxAgeDays ? { publishedAfter: new Date(Date.now() - maxAgeDays * 864e5).toISOString() } : {}) }).toString();
    const r = await fetch(u);
    if (!r.ok) throw new Error(`youtube search ${r.status}: ${(await r.text()).slice(0, 200)}`);
    for (const it of (await r.json()).items ?? []) if (it.id?.videoId) ids.push(it.id.videoId);
  }
  return ytVideos(ids);
}

const find = (c: any, query: string = c.query) => c.source === "youtube" ? ytSearch(query, c.max_age_days) : braveSearch(query);

// categories.min_views drops clips almost nobody watched; categories.max_per_channel stops one brand
// from filling a list. If the capped list has fewer than FILL_TO, the best of the remaining ads fill it
// up to that; ranks beyond it are never padded with more of the same brand.
const MAX_RANKS = 20; // same limit as the ads_rank_check constraint
const FILL_TO = 10;
function topRows(pool: any[], minViews = 0, maxPerChannel: number | null = null): Row[] {
  const ok = pool.filter((x) => x.view_count >= minViews);
  const perChannel = new Map<string, number>(), first: any[] = [], extra: any[] = [];
  for (const x of ok) { // pool is sorted by views, so each channel keeps its most-viewed ads
    const n = perChannel.get(x.channel) ?? 0;
    perChannel.set(x.channel, n + 1);
    (maxPerChannel && n >= maxPerChannel ? extra : first).push(x);
  }
  return [...first, ...extra.slice(0, Math.max(0, FILL_TO - first.length))].slice(0, MAX_RANKS).sort((a, b) => b.view_count - a.view_count)
    .map((x, i) => ({ ...x, rank: i + 1 }));
}

// "มาแรง": official ads published in the last 90 days, most viewed first. (It used to rank by views
// gained per day, which the YouTube API policy doesn't allow: no metrics derived from API data.)
const TRENDING = "trending";
// the general "ads on YouTube" category
const GENERAL = "youtube";
// theme categories have no brand list of their own (e.g. โฆษณาซึ้ง)
const isTheme = (c: any) => !c.brands && c.id !== TRENDING && c.id !== GENERAL;
const CAT_COLS = "id, query, match, brands, source, min_views, max_per_channel, max_age_days";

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

// The general category's search turns up big brand ads that the brand categories' own searches miss,
// so each brand category also considers those from its own brands (its match rule still applies).
// Only results fetched in this run are reused: no extra API calls, no older view counts.
// A {"only":…} run or a dry run has none, so it ranks the category's own search alone.
function ownBrands(c: any, general: any[]): any[] {
  if (!c.brands || c.id === TRENDING) return [];
  const own = new RegExp(c.brands, "i");
  return general.filter((x) => own.test(x.video?.creator ?? ""));
}

// No ad appears in both a theme category and a brand category. Themes choose first (Unsung Hero belongs
// in โฆษณาซึ้ง, not only under insurance), then brand categories skip what the themes show.
// "youtube" and "trending" are other views of the same ads and may repeat them.
async function takenByThemes(db: ReturnType<typeof admin>, c: any, all: any[]): Promise<Set<string>> {
  const themes = all.filter(isTheme).map((t) => t.id);
  if (isTheme(c) || c.id === GENERAL || c.id === TRENDING || !themes.length) return new Set();
  const { data, error } = await db.from("ads").select("url, title, channel").in("category_id", themes);
  if (error) throw error;
  // both keys: another upload of a theme's ad must not show up in a brand category either
  return new Set((data ?? []).flatMap((a) => [videoKey(a.url), titleKey(a.channel, a.title, a.url)]));
}

// one standard link per YouTube video (youtube.com / www / m. / youtu.be all become the same),
// so the same clip can't be listed twice
const canonicalUrl = (url: string) => {
  const id = youtubeId(url);
  return id ? `https://www.youtube.com/watch?v=${id}` : url;
};
const videoKey = (url: string) => youtubeId(url) ?? url;

// Brands upload the same ad more than once under one title, which reads as a repeat in a list: keep
// only the most viewed one per channel + title, so the next ad moves up. (Same rule as uniqueTitles()
// in the rankings function: ignore case, spaces, punctuation and emoji.)
const titleKey = (channel: string, title: string, url: string) => {
  const t = String(title).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  return t ? `${channel}\n${t}` : videoKey(url);
};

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
    }))
    .filter((x) => /^https:\/\//.test(x.url) && x.view_count > 0 && x.thumbnail_url && !NOT_AD.test(x.title) &&
      (!fits || fits.test(`${x.title} ${x.channel}`)) && isOfficial(x.channel))
    .sort((a, b) => b.view_count - a.view_count) // most viewed first, so that upload is the one kept
    .filter((x) => {
      const video = videoKey(x.url), title = titleKey(x.channel, x.title, x.url);
      if (seen.has(video) || seen.has(title)) return false;
      seen.add(video).add(title);
      return true;
    });
}

// Tuning helper: per search, how many results came back and why each was dropped. Writes nothing.
// `set` tries unsaved settings: {"query","source","match","brands","min_views","max_per_channel","max_age_days"}
async function dryRun(db: ReturnType<typeof admin>, id: string, set: Record<string, any>) {
  const { data: all } = await db.from("categories").select(CAT_COLS);
  const cat: any = (all ?? []).find((c: any) => c.id === id);
  if (!cat) return json({ error: "no such category" }, 404);
  for (const k of ["query", "source", "match", "brands", "min_views", "max_per_channel", "max_age_days"]) if (k in set) cat[k] = set[k];
  OFFICIAL = new RegExp((all ?? []).map((c: any) => c.brands).filter(Boolean).join("|"), "i");
  const fits = cat.match ? new RegExp(cat.match, "i") : null;
  const out: unknown[] = [], found: any[] = [];
  for (const q of queries(cat.query)) {
    const res = await find(cat, q);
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
  }
  const exclude = await takenByThemes(db, cat, all ?? []);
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
  // optional body:
  //   {"only":"game"}                         re-scrape one category
  //   {"only":"food","dry":true,"query":"…"}  try settings for one category: report the resulting ranking, save nothing
  const body = await req.json().catch(() => ({}));
  const only = typeof body?.only === "string" ? body.only : "";
  if (only && body?.dry) return dryRun(db, only, body);
  const { data: all, error } = await db.from("categories").select(CAT_COLS);
  if (error) return json({ error: error.message }, 500);
  const brandList = (all ?? []).map((c) => c.brands).filter(Boolean).join("|");
  if (!brandList) return json({ error: "no brands configured in categories.brands" }, 500);
  OFFICIAL = new RegExp(brandList, "i");
  // theme categories run first (see takenByThemes), then the general one (see ownBrands)
  const order = (c: any) => isTheme(c) ? 0 : c.id === GENERAL ? 1 : 2;
  const cats = (only ? (all ?? []).filter((c) => c.id === only) : [...(all ?? [])])
    .sort((a, b) => order(a) - order(b));
  let general: any[] = [];

  const report: Record<string, string | number> = {};
  for (const c of cats) {
    if (!c.query?.trim()) continue;
    try {
      const exclude = await takenByThemes(db, c, all ?? []);
      const fits = c.match ? new RegExp(c.match, "i") : null;
      const results = await find(c);
      // keep only what passes the general category's own rule (Thai, no music videos…)
      if (c.id === GENERAL) general = results.filter((x) => !fits || fits.test(`${x.title} ${x.video?.creator ?? ""}`));
      const top = topRows(pick([...results, ...ownBrands(c, general)], fits, exclude), c.min_views, c.max_per_channel);
      const { error: e } = await db.rpc("replace_category_ads", { p_category: c.id, p_rows: top });
      if (e) throw e;
      report[c.id] = top.length;
    } catch (e) {
      report[c.id] = `error: ${(e as Error).message}`; // other categories keep going; old data kept
    }
  }
  // rows no run could refresh for 28 days, and the old daily view history, must not be kept
  const old = new Date(Date.now() - 28 * 864e5).toISOString();
  const { error: pe } = await db.from("ads").delete().lt("scraped_at", old);
  const { error: ve } = await db.from("view_snapshots").delete().lt("taken_at", new Date(Date.now() - 14 * 864e5).toISOString());
  if (pe || ve) report.cleanup = `error: ${(pe ?? ve)!.message}`;
  return json({ ok: true, report, at: new Date().toISOString() });
});
