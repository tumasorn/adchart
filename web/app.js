(() => {
  const C = window.APP_CONFIG || {};
  const DEMO = !C.API_URL;
  const $ = (s) => document.querySelector(s);
  // earlier versions remembered the donor's email to unlock ranks 4-10; nothing is locked any more
  try { localStorage.removeItem("adrank_email"); } catch { /* private mode */ }

  const one = (x) => (Math.round(x * 10) / 10).toLocaleString("th-TH");
  const fmt = (n) => n >= 1e6 ? `${one(n / 1e6)} ล้าน` : n >= 1e4 ? `${one(n / 1e4)} หมื่น` : n.toLocaleString("th-TH");
  const viewsHTML = (n) => `${fmt(n)}<small>วิว</small>`;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https:\/\//i.test(u) ? u : "#");
  // YouTube thumbnails in the size actually shown: 320px 16:9 (mqdefault), plus 480px for the big #1 card
  // (same helper in build/prerender.mjs)
  const img = (url, big) => {
    const small = url.replace(/^(https:\/\/i\.ytimg\.com\/vi\/[^/]+\/)hqdefault\.jpg/, "$1mqdefault.jpg");
    return `src="${esc(small)}"` + (big && small !== url ? ` srcset="${esc(small)} 320w, ${esc(url)} 480w" sizes="(min-width: 640px) 340px, 100vw"` : "");
  };

  let state = { categories: [], current: "" };

  // ---------- API ----------
  async function api(category) {
    if (DEMO) return demoApi(category);
    const r = await fetch(`${C.API_URL}${category ? `?category=${encodeURIComponent(category)}` : ""}`);
    if (!r.ok) throw new Error("โหลดข้อมูลไม่สำเร็จ");
    return r.json();
  }

  // ---------- render ----------
  function renderTop3(list) {
    const el = $("#top3");
    if (!list?.length) { el.innerHTML = `<div class="empty">ยังไม่มีข้อมูล — ระบบจะเก็บข้อมูลรอบแรกเร็ว ๆ นี้</div>`; return; }
    const below = !!document.body.dataset.category; // category pages put these cards under the ranking
    el.innerHTML = list.map((a, i) => `
      <a class="card r${i + 1}" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">
        <div class="thumb">
          <img ${img(a.thumbnail_url, !i)} alt="" ${i || below ? 'loading="lazy"' : 'fetchpriority="high"'} />
          <span class="badge">#${i + 1}</span>
          <span class="play" aria-hidden="true">▶</span>
        </div>
        <div class="card-body">
          <div class="views">${viewsHTML(a.view_count)}</div>
          <div class="title">${esc(a.title)}</div>
        </div>
      </a>`).join("");
  }

  function renderChips() {
    if (!state.categories.length) return; // keep the pre-rendered chips until data arrives
    $("#chips").innerHTML = state.categories.map((c) => `
      <button class="chip" type="button" data-id="${esc(c.id)}" aria-pressed="${c.id === state.current}">
        ${esc(c.emoji)} ${esc(c.name_th)}
      </button>`).join("");
  }

  const rowHTML = (a) => `
    <a class="row r${a.rank}" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">
      <span class="n">${a.rank}</span>
      <span class="t"><img ${img(a.thumbnail_url)} alt="" loading="lazy" /></span>
      <span class="meta">
        <div class="v">${viewsHTML(a.view_count)}</div>
        <div class="tt">${esc(a.title)}</div>
        ${a.channel ? `<div class="ch">${esc(a.channel)}</div>` : ""}
      </span>
    </a>`;

  // keep in step with categories.max_per_channel in the database
  const MAX_PER_BRAND = { beauty: 2, emotion: 3, game: 3, shopping: 3, apps: 3, trending: 2 };

  function renderRanking(cat) {
    const el = $("#ranking");
    if (!cat || !cat.items?.length) {
      el.innerHTML = `<div class="empty">หมวดนี้ยังไม่มีข้อมูล</div>`;
      return;
    }
    const max = MAX_PER_BRAND[cat.id];
    const note = [
      cat.id === "trending" && "โฆษณาที่เผยแพร่ใน 90 วันล่าสุด เรียงตามยอดวิว",
      cat.id === "youtube" && "ค้นหาจาก YouTube โดยตรง (ช่องทางการของแบรนด์)",
      max && `ไม่เกิน ${max} โฆษณาต่อช่อง เพื่อให้เห็นหลายแบรนด์ (เกินได้ถ้ายังไม่ครบ 10 อันดับ)`,
    ].filter(Boolean).join(" · ");
    const html = (note ? `<p class="note">${note}</p>` : "") + cat.items.slice(0, 10).map(rowHTML).join("")
      + (cat.items.length > 10 ? `<details class="more"><summary>ดูอันดับ 11${cat.items.length > 11 ? `–${cat.items.length}` : ""}</summary>${cat.items.slice(10).map(rowHTML).join("")}</details>` : "");
    el.innerHTML = html;
  }

  // links to neighbouring categories under the ranking (same table in build/prerender.mjs)
  const RELATED = {
    food: ["health", "apps", "shopping"], tech: ["apps", "home", "game"], car: ["travel", "finance", "tech"],
    beauty: ["health", "shopping", "food"], finance: ["emotion", "car", "home"], emotion: ["finance", "youtube", "food"],
    game: ["tech", "apps", "trending"], shopping: ["apps", "food", "beauty"], apps: ["food", "shopping", "tech"],
    travel: ["car", "food", "shopping"], home: ["finance", "car", "tech"], health: ["food", "beauty", "emotion"],
    youtube: ["trending", "emotion", "food"], trending: ["youtube", "food", "tech"],
  };
  function renderRelated(id) {
    if (document.body.dataset.ssr !== "1" || !state.categories.length) return; // category pages exist only on the built site
    const links = (RELATED[id] ?? []).map((r) => state.categories.find((c) => c.id === r)).filter(Boolean)
      .map((c) => `<a href="${esc(c.id)}.html">${esc(c.emoji)} ${esc(c.name_th)}</a>`).join("");
    $("#related").innerHTML = links && `<span>ดูหมวดใกล้เคียง</span>${links}`;
  }

  function renderUpdated(ts) {
    $("#updated").textContent = ts
      ? `อัปเดต ${new Date(ts).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}`
      : "";
  }

  // ---------- flow ----------
  let seq = 0; // only the latest request may render (a slow earlier one must not overwrite it)
  async function load(category, keep) {
    const my = ++seq;
    state.current = category;
    renderChips();
    if (!keep) $("#ranking").innerHTML = `<div class="skel" style="height:280px"></div>`;
    try {
      const d = await api(category);
      if (my !== seq) return d;
      if (!state.categories.length) {
        state.categories = d.categories || [];
        if (!category && state.categories[0]) return load(state.categories[0].id, keep);
      }
      renderTop3(d.top3);
      renderUpdated(d.updatedAt);
      renderChips();
      const open = keep && $("#ranking .more")?.open;
      renderRanking(d.category);
      renderRelated(category);
      if (open && $("#ranking .more")) $("#ranking .more").open = true;
      return d;
    } catch (e) {
      if (my !== seq || (keep && $("#ranking .row"))) return;
      $("#ranking").innerHTML = `<div class="empty">${esc(e.message)} <br><button class="btn primary" style="margin-top:12px" onclick="location.reload()">ลองใหม่</button></div>`;
    }
  }

  // ---------- search ----------
  // search.json is written at build time (build/prerender.mjs) and fetched only when someone searches
  const q = $("#q");
  const plain = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  let index;
  const loadIndex = () => (index ??= fetch("search.json")
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .catch((e) => { index = undefined; throw e; })); // try again on the next keystroke

  const foundHTML = (a) => `
    <a class="row" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">
      <span class="n" aria-hidden="true">${esc(a.emoji)}</span>
      <span class="t"><img ${img(a.thumbnail_url)} alt="" loading="lazy" /></span>
      <span class="meta">
        <div class="v">${viewsHTML(a.view_count)}</div>
        <div class="tt">${esc(a.title)}</div>
        ${a.channel ? `<div class="ch">${esc(a.channel)}</div>` : ""}
        <div class="where">อันดับ ${a.rank} · ${esc(a.category)}</div>
      </span>
    </a>`;

  function showFound(on) {
    $("#found").hidden = !on;
    $("#chips").hidden = on; // on a phone the 14 chips would push the results off the screen
    $("#ranking").hidden = on;
    $(".share").hidden = on;
    $("#related").hidden = on;
  }

  async function search() {
    const text = q.value, key = plain(text);
    showFound(!!key);
    if (!key) return;
    let html;
    try {
      const hits = (await loadIndex()).filter((a) => plain(a.title).includes(key) || plain(a.channel).includes(key))
        .sort((a, b) => b.view_count - a.view_count);
      html = hits.length
        ? `<p class="note">พบ ${hits.length} โฆษณา${hits.length > 30 ? " (แสดง 30 ยอดวิวสูงสุด)" : ""}</p>` + hits.slice(0, 30).map(foundHTML).join("")
        : `<div class="empty">ไม่พบ “${esc(text.trim())}” ในอันดับตอนนี้</div>`;
    } catch {
      html = `<div class="empty">ค้นหาไม่ได้ชั่วคราว ลองใหม่อีกครั้ง</div>`;
    }
    if (q.value === text) $("#found").innerHTML = html; // a slow download must not overwrite newer typing
  }
  q.addEventListener("focus", () => loadIndex().catch(() => {}));
  q.addEventListener("input", search);

  // ---------- donate sheet ----------
  const dlg = $("#donate");
  function openDonate() {
    $("#kofiBtn").href = C.KOFI_URL;
    $("#stripeBtn").href = C.STRIPE_LINK;
    dlg.showModal();
  }

  // ---------- share ----------
  // plain share links opened on tap: no third-party scripts or trackers on the page
  const SHARE = {
    line: (u) => `https://social-plugins.line.me/lineit/share?url=${u}`,
    facebook: (u) => `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    x: (u, t) => `https://twitter.com/intent/tweet?url=${u}&text=${t}`,
  };
  async function share(btn) {
    const url = location.origin + location.pathname; // without ?fbclid= and the like
    const to = SHARE[btn.dataset.share];
    if (to) {
      window.open(to(encodeURIComponent(url), encodeURIComponent(document.title)), "_blank", "noopener");
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = "คัดลอกแล้ว ✓";
      setTimeout(() => { btn.textContent = "คัดลอกลิงก์"; }, 2000);
    } catch {
      prompt("คัดลอกลิงก์นี้", url);
    }
  }

  document.addEventListener("click", (ev) => {
    const shareBtn = ev.target.closest("[data-share]");
    if (shareBtn) { share(shareBtn); return; }
    const chip = ev.target.closest(".chip");
    if (chip) {
      ev.preventDefault(); // pre-rendered chips are <a href="food.html"> links for crawlers
      // on the built site each category has its own page: keep the address bar shareable
      if (document.body.dataset.ssr === "1") {
        history.replaceState(null, "", `${chip.dataset.id}.html`);
      }
      const id = chip.dataset.id;
      load(id).then((d) => {
        if (document.body.dataset.ssr === "1" && state.current === id) retitle(id, d?.category?.items);
      });
      return;
    }
    if (ev.target.closest("[data-open-donate]")) { ev.preventDefault(); openDonate(); }
  });
  dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); }); // tap backdrop to close

  // ---------- demo data (used only when API_URL is empty) ----------
  function demoApi(category) {
    const cats = [
      ["food", "อาหารและเครื่องดื่ม", "🍜", ["#ff7a45", "#ffc94a"]],
      ["tech", "มือถือและเทคโนโลยี", "📱", ["#4f7cff", "#7ee2ff"]],
      ["car", "รถยนต์", "🚗", ["#3a3a4c", "#ff3d5a"]],
      ["beauty", "ความงาม", "💄", ["#ff5fa2", "#ffd1e8"]],
      ["finance", "ธนาคารและประกัน", "🏦", ["#16a36b", "#a7f0c9"]],
      ["emotion", "โฆษณาซึ้ง", "🥹", ["#8a5cff", "#ffb3c7"]],
    ];
    const thumb = (emoji, [a, b], n) => "data:image/svg+xml;utf8," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><text x="160" y="108" font-size="64" text-anchor="middle">${emoji}</text><text x="300" y="166" font-size="16" fill="#fff" fill-opacity=".8" text-anchor="end" font-family="sans-serif">DEMO ${n}</text></svg>`);
    const all = {};
    cats.forEach(([id, name, emoji, col], ci) => {
      all[id] = Array.from({ length: 20 }, (_, i) => ({
        rank: i + 1, category_id: id, video_id: `${id}${i}`,
        title: `ตัวอย่างโฆษณาหมวด${name} อันดับ ${i + 1}`,
        thumbnail_url: thumb(emoji, col, i + 1),
        url: `https://www.youtube.com/results?search_query=${encodeURIComponent("โฆษณา " + name)}`,
        view_count: Math.round((98e6 - ci * 9e6) / (1 + i * 0.6)),
        scraped_at: new Date(new Date().setHours(3, 0, 0, 0)).toISOString(),
      }));
    });
    const top3 = Object.values(all).flat().sort((a, b) => b.view_count - a.view_count).slice(0, 3);
    const out = {
      categories: cats.map(([id, name_th, emoji]) => ({ id, name_th, emoji })),
      top3, updatedAt: top3[0].scraped_at,
    };
    if (category) out.category = { id: category, items: all[category] || [] };
    return new Promise((r) => setTimeout(() => r(out), 250));
  }

  // keep heading / intro / tab title in step with the category page we just switched to
  // (same wording as build/prerender.mjs)
  function retitle(id, items) {
    const count = items?.length;
    const names = [...new Set((items ?? []).map((a) => a.channel).filter(Boolean))].slice(0, 3);
    const brands = names.length ? ` แบรนด์ในอันดับ เช่น ${names.join(", ")}` : "";
    const c = state.categories.find((x) => x.id === id);
    if (!c) return;
    const trend = id === "trending";
    const name = trend ? "โฆษณามาแรง" : c.name_th.startsWith("โฆษณา") ? c.name_th : `โฆษณา${c.name_th}`;
    const ranks = count ? ` ${count} อันดับ` : "";
    const suffix = trend ? " ใหม่ล่าสุด ยอดวิวสูงสุด" : " ยอดวิวสูงสุด";
    const h1 = document.querySelector(".page-title"), intro = document.querySelector(".intro");
    if (h1) h1.textContent = `${c.emoji} ${name}${suffix}`;
    if (intro) intro.textContent = (trend
      ? "โฆษณาไทยที่เผยแพร่ใน 90 วันล่าสุด จากช่องทางการของแบรนด์ เรียงตามยอดวิว อัปเดตทุกวัน"
      : `${name}${ranks} จากช่องทางการของแบรนด์ เรียงตามยอดวิว อัปเดตทุกวัน`) + brands;
    document.title = `${name}${trend ? " ใหม่ล่าสุด ยอดวิวสูงสุด" : ` ยอดวิวสูงสุด${ranks}`} — แอดชาร์ต AdChart TH`;
  }

  if (DEMO) $("#demoBanner").hidden = false;
  // category pages (food.html, car.html…) are pre-rendered at build time with data-category set
  load(document.body.dataset.category || "", document.body.dataset.ssr === "1");
})();
