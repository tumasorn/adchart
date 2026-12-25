// Public read API used by the website.
//   GET  /rankings                 -> categories + site-wide top 3
//   GET  /rankings?category=food   -> + that category's full ranking (up to 20)
// Every rank is free: the YouTube API policy doesn't allow gating access to videos, so donations are
// voluntary and unlock nothing. POST {category} still answers, for pages cached before 2026-12-23.
import { admin, cors, json } from "../_shared/util.ts";

const COLS = "rank, video_id, title, channel, thumbnail_url, url, view_count, scraped_at, category_id";

type Ad = { rank: number; video_id: string; title: string; channel: string; view_count: number; scraped_at: string; category_id: string };

// keep only rows from each category's latest scrape (drops leftover ranks from older days)
function latestOnly<T extends Ad>(rows: T[]): T[] {
  const latest = new Map<string, string>();
  for (const r of rows) if ((latest.get(r.category_id) ?? "") < r.scraped_at) latest.set(r.category_id, r.scraped_at);
  // rows written in the same scrape share a transaction timestamp; allow 1 minute of slack
  return rows.filter((r) => Date.parse(latest.get(r.category_id)!) - Date.parse(r.scraped_at) < 60_000);
}

// The owner doesn't count brand music videos as ads. categories.match drops them when scraping
// (migrations/020); this also hides rows stored before that. "Vale Vale" (Alok x Free Fire) is a
// song whose title does not say so (migrations/021).
const MUSIC_VIDEO = /\bMV\b|music\s*video|มิวสิ[กค]\s*วิ?ดีโอ|เอ็มวี|vale\W*vale/i;

// Brands upload the same ad more than once (or in several cuts) under one title, which reads as a
// repeat in a list: show only the most viewed one per channel + title, and close the gap in the ranks.
// Rows must arrive in rank order.
function uniqueTitles<T extends Ad>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    // ignore case, spaces, punctuation and emoji; keep letters, Thai vowel/tone marks and digits
    const title = String(r.title).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
    const key = title ? `${r.channel}\n${title}` : r.video_id;
    return !seen.has(key) && !!seen.add(key);
  }).map((r, i) => ({ ...r, rank: i + 1 }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = new URL(req.url);
  let category = url.searchParams.get("category") ?? "";
  if (req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    category = typeof b.category === "string" ? b.category : category;
  }

  const db = admin();
  const [catsQ, adsQ] = await Promise.all([
    db.from("categories").select("id, name_th, name_en, emoji").order("sort_order"),
    db.from("ads").select(COLS).limit(1000),
  ]);
  if (catsQ.error || adsQ.error) return json({ error: "db" }, 500);
  const ads = latestOnly((adsQ.data ?? []) as (Ad & Record<string, unknown>)[])
    .filter((a) => !MUSIC_VIDEO.test(a.title));

  // site-wide top 3, de-duplicated by video (same ad can rank in two categories)
  const seen = new Set<string>();
  const top3 = [...ads].sort((a, b) => b.view_count - a.view_count)
    .filter((a) => !seen.has(a.video_id) && seen.add(a.video_id)).slice(0, 3);

  const out: Record<string, unknown> = {
    categories: catsQ.data,
    top3,
    updatedAt: ads.reduce((m, a) => (a.scraped_at > m ? a.scraped_at : m), "") || null,
  };

  if (category) {
    const rows = uniqueTitles(ads.filter((a) => a.category_id === category).sort((a, b) => a.rank - b.rank));
    out.category = { id: category, items: rows, total: rows.length, unlocked: true };
  }

  return json(out, 200, { "Cache-Control": "public, max-age=300" });
});
