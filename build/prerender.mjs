// Build step for GitHub Pages (SEO): copy web/ to _site/, then write the current rankings into
// real HTML so search engines and link previews see the ads without running JavaScript.
//   _site/index.html   home: site-wide top 3 + first category
//   _site/<id>.html    one page per category (own title, description, canonical, JSON-LD)
//   _site/sitemap.xml
//   _site/search.json    every ranked ad, for the search box
// If the API is unreachable the plain site is still published (markers are HTML comments).
import { readFile, writeFile, cp } from "node:fs/promises";

const SRC = "web", OUT = "_site", SITE = "https://tumasorn.github.io/adchart/";
await cp(SRC, OUT, { recursive: true });

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const one = (x) => (Math.round(x * 10) / 10).toLocaleString("th-TH");
const fmt = (n) => n >= 1e6 ? `${one(n / 1e6)} ล้าน` : n >= 1e4 ? `${one(n / 1e4)} หมื่น` : Number(n).toLocaleString("th-TH");
const safeUrl = (u) => (/^https:\/\//i.test(u) ? u : "#");
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

let home, perCat = {};
try {
  const cfg = await readFile(`${SRC}/config.js`, "utf8");
  const API = cfg.match(/API_URL:\s*"([^"]+)"/)[1];
  const get = async (q = "") => {
    const r = await fetch(API + q);
    if (!r.ok) throw new Error(`API ${r.status}`);
    return r.json();
  };
  home = await get();
  for (const c of home.categories) perCat[c.id] = (await get(`?category=${encodeURIComponent(c.id)}`)).category;
} catch (e) {
  console.warn("prerender skipped:", e.message);
  process.exit(0);
}

const cats = home.categories;
const label = (c) => c.id === "trending" ? "โฆษณามาแรง" : c.name_th.startsWith("โฆษณา") ? c.name_th : `โฆษณา${c.name_th}`;
// same helper as web/app.js
const img = (url, big) => {
  const small = url.replace(/^(https:\/\/i\.ytimg\.com\/vi\/[^/]+\/)hqdefault\.jpg/, "$1mqdefault.jpg");
  return `src="${esc(small)}"` + (big && small !== url ? ` srcset="${esc(small)} 320w, ${esc(url)} 480w" sizes="(min-width: 640px) 340px, 100vw"` : "");
};
const views = (a) => `${fmt(a.view_count)}<small>วิว</small>`;

const card = (a, i, below) => `
      <a class="card r${i + 1}" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">
        <div class="thumb"><img ${img(a.thumbnail_url, !i)} alt="" ${i || below ? 'loading="lazy"' : 'fetchpriority="high"'} /><span class="badge">#${i + 1}</span></div>
        <div class="card-body"><div class="views">${views(a)}</div><div class="title">${esc(a.title)}</div></div>
      </a>`;
// `first`: how many rows are on screen at once (category pages), so their pictures load right away
const row = (a, i, first = 0) => `
      <a class="row r${a.rank}" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">
        <span class="n">${a.rank}</span>
        <span class="t"><img ${img(a.thumbnail_url)} alt="" ${i < first ? (i ? "" : 'fetchpriority="high"') : 'loading="lazy"'} /></span>
        <span class="meta"><div class="v">${views(a)}</div><div class="tt">${esc(a.title)}</div>${a.channel ? `<div class="ch">${esc(a.channel)}</div>` : ""}</span>
      </a>`;
const chips = (current) => cats.map((c) =>
  `<a class="chip" href="${esc(c.id)}.html" data-id="${esc(c.id)}" aria-pressed="${c.id === current}">${esc(c.emoji)} ${esc(c.name_th)}</a>`).join("");
const list = (cat, first) => {
  if (!cat?.items?.length) return `<div class="empty">กำลังเก็บข้อมูล — อันดับจะขึ้นหลังรอบอัปเดตถัดไป</div>`;
  const items = cat.items;
  return items.slice(0, 10).map((a, i) => row(a, i, first)).join("") + (items.length > 10 ? `<details class="more"><summary>ดูอันดับ 11${items.length > 11 ? `–${items.length}` : ""}</summary>${items.slice(10).map((a) => row(a, 10)).join("")}</details>` : "");
};
// same helpers as web/app.js
const RELATED = {
  food: ["health", "apps", "shopping"], tech: ["apps", "home", "game"], car: ["travel", "finance", "tech"],
  beauty: ["health", "shopping", "food"], finance: ["emotion", "car", "home"], emotion: ["finance", "youtube", "food"],
  game: ["tech", "apps", "trending"], shopping: ["apps", "food", "beauty"], apps: ["food", "shopping", "tech"],
  travel: ["car", "food", "shopping"], home: ["finance", "car", "tech"], health: ["food", "beauty", "emotion"],
  youtube: ["trending", "emotion", "food"], trending: ["youtube", "food", "tech"],
};
const related = (id) => {
  const links = (RELATED[id] ?? []).map((r) => cats.find((c) => c.id === r)).filter(Boolean)
    .map((c) => `<a href="${esc(c.id)}.html">${esc(c.emoji)} ${esc(c.name_th)}</a>`).join("");
  return links && `<span>ดูหมวดใกล้เคียง</span>${links}`;
};
const brands = (items) => {
  const names = [...new Set((items ?? []).map((a) => a.channel).filter(Boolean))].slice(0, 3);
  return names.length ? ` แบรนด์ในอันดับ เช่น ${names.join(", ")}` : "";
};
const itemList = (name, items) => ({
  "@type": "ItemList", name, numberOfItems: items.length,
  itemListElement: items.map((a, i) => ({ "@type": "ListItem", position: i + 1, url: a.url, name: a.title })),
});

// cache-busting: GitHub Pages lets browsers keep CSS/JS for 10 minutes, so after an update visitors
// could see new HTML with an old stylesheet. Every build stamps the asset links with a version.
const BUILD = Date.now().toString(36);
const stamp = (html) => html.replace(/(href|src)="(style\.css|app\.js|config\.js|stats\.js)"/g, `$1="$2?v=${BUILD}"`);
const css = (await readFile(`${SRC}/style.css`, "utf8")).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\n\s*/g, "\n");
const tpl = stamp((await readFile(`${SRC}/index.html`, "utf8"))
  .replace('<link rel="stylesheet" href="style.css" />', () => `<style>${css}</style>`));
await writeFile(`${OUT}/contact.html`, stamp(await readFile(`${SRC}/contact.html`, "utf8")));
await writeFile(`${OUT}/privacy.html`, stamp(await readFile(`${SRC}/privacy.html`, "utf8")));
const urls = [];

// Category pages show that category's ranking first; the site-wide top 3 moves below it (the home page
// keeps the top 3 on top). Someone arriving from search for "food ads" sees food ads straight away.
const topFirst = /(<section aria-labelledby="h-top">[\s\S]*?<\/section>)(\s*)(<section aria-labelledby="h-cat"[\s\S]*?<\/section>)/;
if (!topFirst.test(tpl)) throw new Error("index.html sections not found");

function render({ id = "", file, title, desc, h1, intro, listCat }) {
  const url = SITE + (file === "index.html" ? "" : file);
  urls.push(url);
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": SITE + "#site", name: "แอดชาร์ต AdChart TH", alternateName: "AdChart TH", url: SITE, inLanguage: "th" },
      { "@type": "CollectionPage", name: title, url, description: desc, isPartOf: { "@id": SITE + "#site" }, dateModified: home.updatedAt ?? today,
        mainEntity: itemList(h1, id ? (listCat?.items ?? []) : home.top3) },
      ...(id ? [{ "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "แอดชาร์ต", item: SITE },
        { "@type": "ListItem", position: 2, name: h1, item: url }] }] : []),
    ],
  };
  const head = `<link rel="canonical" href="${url}" />
  <meta property="og:locale" content="th_TH" />
  <meta property="og:site_name" content="แอดชาร์ต AdChart TH" />
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`;
  let html = (id ? tpl.replace(topFirst, "$3$2$1") : tpl)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, `$1${esc(desc)}`)
    .replace(/(<meta property="og:title" content=")[^"]*/, `$1${esc(title)}`)
    .replace(/(<meta property="og:description" content=")[^"]*/, `$1${esc(desc)}`)
    .replace(/(<meta property="og:url" content=")[^"]*/, `$1${url}`)
    .replace("<!--SSR:HEAD-->", head)
    .replace(/\s*<div class="demo-banner"[^>]*>[^<]*<\/div>/, "") // demo notice is for local copies only
    .replace('<body data-category="">', `<body data-category="${esc(id)}" data-ssr="1">`)
    .replace(/<!--SSR:H1-->[\s\S]*?<!--\/SSR:H1-->/, esc(h1))
    .replace(/<!--SSR:INTRO-->[\s\S]*?<!--\/SSR:INTRO-->/, esc(intro))
    .replace("<!--SSR:TOP3-->", home.top3.map((a, i) => card(a, i, !!id)).join(""))
    .replace("<!--SSR:CHIPS-->", chips(id || cats[0]?.id))
    .replace("<!--SSR:LIST-->", list(listCat, id ? 4 : 0))
    .replace("<!--SSR:RELATED-->", related(id || cats[0]?.id));
  return writeFile(`${OUT}/${file}`, html);
}

const homeIntro = tpl.match(/<!--SSR:INTRO-->([\s\S]*?)<!--\/SSR:INTRO-->/)[1];
await render({
  file: "index.html",
  title: "แอดชาร์ต AdChart TH — ชาร์ตโฆษณาไทยยอดวิวสูงสุด อัปเดตทุกวัน",
  desc: "จัดอันดับโฆษณาไทยยอดวิวสูงสุดจากช่องทางการของแบรนด์ แยกหมวดอาหาร มือถือ รถยนต์ ความงาม ธนาคาร เกม ช้อปปิ้ง แอป ท่องเที่ยว บ้าน สุขภาพ โฆษณาซึ้ง และโฆษณามาแรง อัปเดตทุกวัน",
  h1: "ชาร์ตโฆษณาไทย ยอดวิวสูงสุด",
  intro: homeIntro,
  listCat: perCat[cats[0]?.id],
});

for (const c of cats) {
  const name = label(c);
  const isTrend = c.id === "trending";
  const n = perCat[c.id]?.items?.length, ranks = n ? ` ${n} อันดับ` : ""; // same wording as retitle() in app.js
  const top = (perCat[c.id]?.items ?? []).slice(0, 3).map((a) => a.title).join(", ");
  await render({
    id: c.id,
    file: `${c.id}.html`,
    title: `${name}${isTrend ? " ใหม่ล่าสุด ยอดวิวสูงสุด" : ` ยอดวิวสูงสุด${ranks}`} — แอดชาร์ต AdChart TH`,
    desc: `${name}${isTrend ? "ใหม่ใน 90 วันล่าสุด เรียงตามยอดวิว" : `ยอดวิวสูงสุด${ranks}`} จากช่องทางการของแบรนด์ อัปเดตทุกวัน${top ? ` — ${top}` : ""}`.slice(0, 300),
    h1: `${c.emoji} ${name}${isTrend ? " ใหม่ล่าสุด ยอดวิวสูงสุด" : " ยอดวิวสูงสุด"}`,
    intro: (isTrend
      ? "โฆษณาไทยที่เผยแพร่ใน 90 วันล่าสุด จากช่องทางการของแบรนด์ เรียงตามยอดวิว อัปเดตทุกวัน"
      : `${name}${ranks} จากช่องทางการของแบรนด์ เรียงตามยอดวิว อัปเดตทุกวัน`) + brands(perCat[c.id]?.items),
    listCat: perCat[c.id],
  });
}

// search box index: every ranked ad once, listed under its own category rather than youtube/trending
const mixed = ["youtube", "trending"];
const found = new Map();
for (const c of [...cats].sort((a, b) => mixed.includes(a.id) - mixed.includes(b.id))) {
  for (const a of perCat[c.id]?.items ?? []) {
    if (!found.has(a.url)) found.set(a.url, { title: a.title, channel: a.channel, url: a.url, thumbnail_url: a.thumbnail_url,
      view_count: a.view_count, rank: a.rank, emoji: c.emoji, category: c.name_th });
  }
}
await writeFile(`${OUT}/search.json`, JSON.stringify([...found.values()]));

urls.push(SITE + "contact.html", SITE + "privacy.html");
await writeFile(`${OUT}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq></url>`).join("\n")}
</urlset>
`);
console.log(`prerendered ${urls.length - 2} pages + sitemap.xml`);
