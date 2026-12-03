function frameCount(duration, stored) {
  const n = Number(stored);
  if (n >= 1) return n;
  const dur = Number(duration) > 0 ? Number(duration) : 8;
  return Math.min(48, Math.max(16, Math.round(dur / 90)));
}
const SORTS = [
  ["modified", "Date modified"],
  ["added", "Date added"],
  ["watched", "Last watched"],
  ["duration", "Longest"],
  ["duration_asc", "Shortest"],
  ["name", "Name"],
  ["name_desc", "Name Z–A"],
  ["progress", "Most progress"],
];

function loadSeen() {
  try {
    const ids = JSON.parse(sessionStorage.getItem("surpriseSeen") || "[]");
    return new Set(Array.isArray(ids) ? ids.map(String) : []);
  } catch {
    return new Set();
  }
}

const state = {
  sources: [],
  sort: localStorage.getItem("sort") || "modified",
  favorites: localStorage.getItem("favorites") === "1",
  autoplay: localStorage.getItem("autoplay") === "1",
  surpriseSeen: loadSeen(),
  surpriseBatch: [],
  library: [],
  query: "",
  route: parseRoute(),
};

const main = document.getElementById("main");
const nav = document.getElementById("nav");
const search = document.getElementById("search");
const sidebar = document.getElementById("sidebar");

function parseRoute() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const parts = hash.split("/").filter(Boolean);
  if (parts[0] === "watch" && parts[1]) return { name: "watch", id: parts[1] };
  if (parts[0] === "history") return { name: "history" };
  if (parts[0] === "favorites") return { name: "home", favorites: true };
  if (parts[0] === "source" && parts[1]) {
    return { name: "source", id: parts[1], favorites: parts[2] === "favorites" };
  }
  return { name: "home" };
}

function titleFromFile(name) {
  const base = name.replace(/\.[^.]+$/, "").replace(/ {3,}/g, "  ").trim();
  return base.replace(/\p{L}+/gu, (word) => word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase());
}

function fmtTime(sec) {
  if (!sec || !Number.isFinite(sec)) return "";
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function fmtCreated(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = d.getDate();
  const teen = day % 100;
  const suf = teen >= 11 && teen <= 13 ? "th" : ["th", "st", "nd", "rd"][day % 10] || "th";
  return `${months[d.getMonth()]} ${day}${suf}, ${d.getFullYear()}`;
}

function autoToggle() {
  const on = state.autoplay;
  return `<button class="autoplay ${on ? "on" : ""}" data-autoplay type="button" aria-pressed="${on}"><span class="knob"></span>Autoplay</button>`;
}

function fmtDate(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

async function api(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

const SECTION_ICONS = [
  "M4 6h16v2H4V6zm0 5h10v2H4v-2zm0 5h16v2H4v-2z",
  "M4 4h7v7H4V4zm9 0h7v7h-7V4zM4 13h7v7H4v-7zm9 0h7v7h-7v-7z",
  "M12 3 2 9l10 6 10-6-10-6zm0 13L4.2 12 2 13.2 12 19l10-5.8L19.8 12 12 16z",
  "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-2 14.5v-9l7 4.5-7 4.5z",
  "M21 6H3v12h18V6zm-2 10H5V8h14v8zM8 4h2v2H8V4zm6 0h2v2h-2V4z",
  "M12 2l2.4 7.2H22l-6 4.6 2.3 7.2L12 16.8 5.7 21l2.3-7.2-6-4.6h7.6L12 2z",
  "M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5l-3 3-3-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
  "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm8 5a8 8 0 1 1-16 0 8 8 0 0 1 16 0z",
];

function sourceColor(id) {
  const hue = (Number(id) * 137) % 360;
  return `hsl(${hue} 68% 52%)`;
}

function sectionIcon(id) {
  const path = SECTION_ICONS[Number(id) % SECTION_ICONS.length];
  return `<svg viewBox="0 0 24 24" width="24" height="24" style="color:${sourceColor(id)}"><path fill="currentColor" d="${path}"/></svg>`;
}

function renderNav() {
  const r = state.route;
  const homeOn = r.name === "home" ? "active" : "";
  const sections = state.sources.map((s) => {
    const on = r.name === "source" && r.id === String(s.id) ? "active" : "";
    return `
      <a class="nav-link ${on}" href="#/source/${s.id}">
        ${sectionIcon(s.id)}
        <span>${escapeHtml(s.name)}</span>
        <span class="nav-count">${s.count}</span>
      </a>`;
  }).join("");
  nav.innerHTML = `
    <a class="nav-link ${homeOn}" href="#/">
      <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z"/></svg>
      <span>Home</span>
    </a>
    ${sections ? `<div class="nav-section">${sections}</div>` : ""}
  `;
}

function renderSourceList() {
  const list = document.getElementById("source-list");
  list.innerHTML = state.sources.map((s) => `
    <li class="source-row">
      <div class="source-copy">
        <strong>${escapeHtml(s.name)}</strong>
        <span title="${escapeHtml(s.path)}">${escapeHtml(s.path)}</span>
      </div>
      <button class="icon-quiet" type="button" data-remove="${s.id}" aria-label="Remove ${escapeHtml(s.name)}">
        <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
      </button>
    </li>
  `).join("") || `<li class="source-row"><div class="source-copy"><span>No folders yet</span></div></li>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function channelColor(id) {
  return sourceColor(id);
}

function card(v) {
  const pretty = titleFromFile(v.name);
  const pct = v.duration && v.position ? Math.min(100, (v.position / v.duration) * 100) : 0;
  const poster = v.thumb_state === "ready" ? `/thumbs/${v.id}/poster` : "";
  const sprite = v.thumb_state === "ready" ? `/thumbs/${v.id}/sprite` : "";
  const style = poster ? `style="background-image:url('${poster}')"` : "";
  return `
    <article class="card" data-id="${v.id}">
      <a href="#/watch/${v.id}">
        <div class="thumb" ${style} data-sprite="${sprite}" data-poster="${poster}" data-frames="${frameCount(v.duration, v.thumb_frames)}">
          ${v.duration ? `<span class="badge">${fmtTime(v.duration)}</span>` : ""}
          ${pct > 1 && !v.completed ? `<div class="scrub"><span style="width:${pct}%"></span></div>` : ""}
        </div>
      </a>
      <div class="meta">
        <div class="avatar" style="background:${channelColor(v.source_id)}">${escapeHtml(v.source_name.slice(0, 1).toUpperCase())}</div>
        <div style="min-width:0;flex:1">
          <a href="#/watch/${v.id}"><h3>${escapeHtml(pretty)}</h3></a>
          <p class="subline">${escapeHtml(v.source_name)}<br>${fmtDate(v.mtime)}${v.last_watched_at ? ` · Watched ${fmtDate(v.last_watched_at)}` : ""}</p>
        </div>
        <button class="heart ${v.favorite ? "on" : ""}" data-fav="${v.id}" aria-label="Favorite" type="button">
          ${heartIcon(v.favorite)}
        </button>
      </div>
    </article>`;
}

function heartIcon(on) {
  const outline = "M16.5 3.5c-1.74 0-3.41.81-4.5 2.09C10.91 4.31 9.24 3.5 7.5 3.5 4.42 3.5 2 5.92 2 9c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-.81C18.6 15.86 22 12.78 22 9c0-3.08-2.42-5.5-5.5-5.5zm-4.4 15.85-.1.1-.1-.1C7.14 15.24 4 12.39 4 9c0-2 1.5-3.5 3.5-3.5 1.54 0 3.04.99 3.57 2.36h1.87C13.46 6.49 14.96 5.5 16.5 5.5 18.5 5.5 20 7 20 9c0 3.39-3.14 6.24-7.9 10.35z";
  const solid = "M16.5 3.5c-1.74 0-3.41.81-4.5 2.09C10.91 4.31 9.24 3.5 7.5 3.5 4.42 3.5 2 5.92 2 9c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-.81C18.6 15.86 22 12.78 22 9c0-3.08-2.42-5.5-5.5-5.5z";
  return `<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="${on ? solid : outline}"/></svg>`;
}

async function loadVideos(extra = {}) {
  const params = new URLSearchParams({ sort: state.sort, q: state.query, ...extra });
  return api(`/api/videos?${params}`);
}

function starIcon(on) {
  return on
    ? `<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z"/></svg>`;
}

function chips() {
  const fav = `<button class="chip star ${state.favorites ? "on" : ""}" data-filter="favorites" type="button">${starIcon(state.favorites)}Favorites</button>`;
  const sorts = SORTS.map(([id, label]) =>
    `<button class="chip ${state.sort === id ? "on" : ""}" data-sort="${id}" type="button">${label}</button>`
  ).join("");
  return `<div class="chips">${fav}${sorts}</div>`;
}

function watchFraction(v) {
  if (v.completed) return 1;
  if (!v.duration || v.duration <= 0) return v.last_watched_at ? 1 : 0;
  return Math.min(1, (v.position || 0) / v.duration);
}

function unwatched(v) {
  return !v.last_watched_at && watchFraction(v) < 0.02;
}

function surprisePool(videos) {
  const fresh = videos.filter(unwatched);
  if (fresh.length) return { list: fresh, ordered: false };
  const partial = videos.filter((v) => watchFraction(v) <= 0.5);
  if (partial.length) {
    const least = Math.min(...partial.map(watchFraction));
    return { list: partial.filter((v) => watchFraction(v) <= least + 0.02), ordered: false };
  }
  const oldest = [...videos].sort((a, b) => (a.last_watched_at || 0) - (b.last_watched_at || 0));
  return { list: oldest, ordered: true };
}

function rememberSurprise(ids) {
  state.surpriseBatch = ids;
  sessionStorage.setItem("surpriseSeen", JSON.stringify([...state.surpriseSeen]));
}

function pickSurprise(videos) {
  const { list, ordered } = surprisePool(videos);
  let unseen = list.filter((v) => !state.surpriseSeen.has(String(v.id)));
  if (!unseen.length) {
    state.surpriseSeen.clear();
    unseen = list.slice();
  }
  const count = Math.min(unseen.length, unseen.length > 10 ? 5 + Math.floor(Math.random() * 6) : unseen.length);
  let chosen;
  if (ordered) chosen = unseen.slice(0, count);
  else {
    const copy = unseen.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    chosen = copy.slice(0, count);
  }
  for (const v of chosen) state.surpriseSeen.add(String(v.id));
  rememberSurprise(chosen.map((v) => String(v.id)));
  return chosen;
}

function currentSurprise(videos) {
  const kept = state.surpriseBatch
    .map((id) => videos.find((v) => String(v.id) === id))
    .filter(Boolean);
  if (kept.length) return kept;
  return pickSurprise(videos);
}

function heading() {
  const r = state.route;
  if (r.name === "history") return state.query ? `History results for “${state.query}”` : "Watch history";
  if (r.name === "source") {
    const s = state.sources.find((x) => String(x.id) === r.id);
    return s ? s.name : "Source";
  }
  return state.query ? `Results for “${state.query}”` : "Home";
}

async function renderBrowse(token) {
  const r = state.route;
  const extra = {};
  if (state.favorites) extra.favorites = "1";
  if (r.name === "source") extra.source = r.id;
  const videos = await loadVideos(extra);
  let rail = "";
  if (r.name === "home" && !state.query && !state.favorites && videos.length) {
    state.library = videos;
    const picks = currentSurprise(videos);
    const cont = await loadVideos({ continue: "1", sort: "watched" });
    const newest = [...videos].sort((a, b) => b.discovered_at - a.discovered_at).slice(0, 8);
    rail = `
      <section class="shelf">
        <div class="row-head surprise-head">
          <h2>Surprise me</h2>
          <button class="icon-quiet" id="shuffle" type="button" aria-label="Shuffle">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/></svg>
          </button>
        </div>
        <div class="hrow" id="surprise-slot">${picks.map(card).join("")}</div>
      </section>
      ${cont.length ? `<section class="shelf"><div class="row-head"><h2>Continue watching</h2></div><div class="grid">${cont.map(card).join("")}</div></section>` : ""}
      <section class="shelf"><div class="row-head"><h2>New</h2></div><div class="grid">${newest.map(card).join("")}</div></section>`;
  }
  const grid = videos.length
    ? `<div class="grid">${videos.map(card).join("")}</div>`
    : `<p class="empty">${state.query || state.favorites ? "Nothing matches these filters." : "No videos in this section yet. Indexing picks up new files while the server is running."}</p>`;
  if (token !== renderToken) return;
  const title = `<div class="title-row"><h1 class="page-title">${escapeHtml(heading())}</h1>${autoToggle()}</div>`;
  main.innerHTML = `
    ${title}
    ${chips()}
    ${rail}
    ${r.name === "home" && !state.query && rail ? `<div class="row-head"><h2>All videos</h2></div>` : ""}
    ${grid}
  `;
  bindCards();
}

async function renderWatch(token) {
  const v = await api(`/api/videos/${state.route.id}`);
  const related = await loadVideos({ source: String(v.source_id), sort: "modified" });
  const others = related.filter((x) => x.id !== v.id).slice(0, 12);
  const resume = v.position > 5 && !v.completed;
  if (token !== renderToken) return;
  main.innerHTML = `
    <div class="watch">
      <div>
        <div class="player-shell">
          <video id="player" src="/media/${v.id}" controls preload="metadata" playsinline></video>
          ${resume ? `<div class="resume" id="resume">
            <p>Continue from ${fmtTime(v.position)}?</p>
            <div>
              <button class="btn solid" id="resume-yes" type="button">Continue</button>
              <button class="btn ghost" id="resume-no" type="button">Start over</button>
            </div>
          </div>` : ""}
        </div>
        <div class="watch-head">
          <h1 class="watch-title">${escapeHtml(titleFromFile(v.name))}</h1>
          <button class="heart ${v.favorite ? "on" : ""}" id="watch-fav" type="button" aria-label="Favorite">${heartIcon(v.favorite)}</button>
        </div>
        <p class="created">Date Created: ${fmtCreated(v.birth || v.mtime)}</p>
        ${autoToggle()}
      </div>
      <aside class="related">
        <h2>More in ${escapeHtml(v.source_name)}</h2>
        ${others.map((o) => `
          <a class="related-item" href="#/watch/${o.id}">
            <div class="thumb" ${o.thumb_state === "ready" ? `style="background-image:url('/thumbs/${o.id}/poster')"` : ""}>
              ${o.duration ? `<span class="badge">${fmtTime(o.duration)}</span>` : ""}
            </div>
            <div>
              <h3>${escapeHtml(titleFromFile(o.name))}</h3>
              <p class="subline">${fmtDate(o.mtime)}</p>
            </div>
          </a>`).join("") || `<p class="empty">Nothing else in this section.</p>`}
      </aside>
    </div>
  `;
  wirePlayer(v);
}

function dayLabel(day) {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const start = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(date)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return fmtCreated(date.getTime());
}

async function renderHistory(token) {
  const rows = await api("/api/history");
  const q = state.query.toLowerCase();
  const shown = q ? rows.filter((row) => titleFromFile(row.name).toLowerCase().includes(q) || row.name.toLowerCase().includes(q)) : rows;
  const groups = [];
  for (const row of shown) {
    const last = groups[groups.length - 1];
    if (!last || last.day !== row.day) groups.push({ day: row.day, rows: [row] });
    else last.rows.push(row);
  }
  const body = groups.map((group) => `
    <div class="history-day">
      <h2>${dayLabel(group.day)}</h2>
      <button class="text-btn" type="button" data-clear-day="${group.day}">Remove day</button>
    </div>
    <div class="history-list">
      ${group.rows.map((row) => {
        const poster = row.thumb_state === "ready" ? `/thumbs/${row.id}/poster` : "";
        const pct = row.duration ? Math.min(100, (row.position / row.duration) * 100) : 0;
        return `
          <div class="history-item">
            <a href="#/watch/${row.id}">
              <div class="thumb" ${poster ? `style="background-image:url('${poster}')"` : ""}>
                ${row.duration ? `<span class="badge">${fmtTime(row.duration)}</span>` : ""}
                ${pct > 1 ? `<div class="scrub"><span style="width:${pct}%"></span></div>` : ""}
              </div>
            </a>
            <div class="history-copy">
              <a href="#/watch/${row.id}"><h3>${escapeHtml(titleFromFile(row.name))}</h3></a>
              <p class="subline">${escapeHtml(row.source_name)} · ${fmtTime(row.position) || "0:00"}</p>
            </div>
            <button class="icon-quiet" type="button" data-clear-entry="${row.id}" data-day="${row.day}" aria-label="Remove from history">
              <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>
            </button>
          </div>`;
      }).join("")}
    </div>
  `).join("");
  if (token !== renderToken) return;
  main.innerHTML = `
    <div class="title-row">
      <h1 class="page-title">${escapeHtml(heading())}</h1>
      <div class="title-actions">${rows.length ? `<button class="text-btn" type="button" id="clear-history">Clear all</button>` : ""}${autoToggle()}</div>
    </div>
    ${body || `<p class="empty">${q ? "No history matches that search." : "Nothing played yet."}</p>`}
  `;
  document.querySelector("[data-autoplay]")?.addEventListener("click", toggleAutoplay);
  document.getElementById("clear-history")?.addEventListener("click", async () => {
    if (!confirm("Clear all watch history? This cannot be undone.")) return;
    await api("/api/history", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
    render();
  });
  main.querySelectorAll("[data-clear-day]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/history", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ day: btn.dataset.clearDay }) });
      render();
    });
  });
  main.querySelectorAll("[data-clear-entry]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api("/api/history", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: Number(btn.dataset.clearEntry), day: btn.dataset.day }),
      });
      render();
    });
  });
}

function wirePlayer(v) {
  const video = document.getElementById("player");
  let lastSent = 0;
  const send = (force) => {
    if (!Number.isFinite(video.currentTime)) return;
    const now = Date.now();
    if (!force && now - lastSent < 2000) return;
    lastSent = now;
    const body = JSON.stringify({
      position: video.currentTime,
      duration: video.duration || v.duration || 0,
    });
    fetch(`/api/videos/${v.id}/progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  };
  state.flushProgress = () => send(true);
  video.addEventListener("timeupdate", () => send(false));
  video.addEventListener("pause", () => send(true));
  video.addEventListener("seeked", () => send(true));
  video.addEventListener("ended", () => send(true));
  window.addEventListener("pagehide", () => send(true));

  const resume = document.getElementById("resume");
  const start = (at) => {
    video.currentTime = at;
    resume?.remove();
    video.play().catch(() => {});
  };
  document.getElementById("resume-yes")?.addEventListener("click", () => start(v.position));
  document.getElementById("resume-no")?.addEventListener("click", () => start(0));
  if (!resume && state.autoplay) video.play().catch(() => {});

  document.getElementById("watch-fav").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const on = !btn.classList.contains("on");
    await api(`/api/videos/${v.id}/favorite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on }),
    });
    btn.classList.toggle("on", on);
    btn.innerHTML = heartIcon(on);
    refreshSources();
  });
  document.querySelector("[data-autoplay]")?.addEventListener("click", toggleAutoplay);

  document.addEventListener("keydown", onKey);
  function onKey(e) {
    if (state.route.name !== "watch") {
      document.removeEventListener("keydown", onKey);
      return;
    }
    if (e.target.matches("input, textarea")) return;
    if (e.code === "Space") { e.preventDefault(); video.paused ? video.play() : video.pause(); }
    else if (e.key === "ArrowRight") video.currentTime += 5;
    else if (e.key === "ArrowLeft") video.currentTime -= 5;
    else if (e.key === "l" || e.key === "L") video.currentTime += 10;
    else if (e.key === "j" || e.key === "J") video.currentTime -= 10;
    else if (e.key === "f" || e.key === "F") {
      if (document.fullscreenElement) document.exitFullscreen();
      else video.parentElement.requestFullscreen();
    } else if (e.key === "m" || e.key === "M") video.muted = !video.muted;
  }
}

function bindCards() {
  const shuffle = document.getElementById("shuffle");
  if (shuffle) {
    shuffle.addEventListener("click", () => {
      if (!state.library.length) return;
      const picks = pickSurprise(state.library);
      const slot = document.getElementById("surprise-slot");
      slot.innerHTML = picks.map(card).join("");
      slot.classList.remove("swap");
      void slot.offsetWidth;
      slot.classList.add("swap");
      bindSurface(slot);
    });
  }
  main.querySelectorAll("[data-autoplay]").forEach((btn) => {
    btn.addEventListener("click", toggleAutoplay);
  });
  main.querySelectorAll("[data-filter='favorites']").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.favorites = !state.favorites;
      localStorage.setItem("favorites", state.favorites ? "1" : "0");
      render();
    });
  });
  main.querySelectorAll("[data-sort]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.sort = btn.dataset.sort;
      localStorage.setItem("sort", state.sort);
      render();
    });
  });
  bindSurface(main);
}

function toggleAutoplay(e) {
  state.autoplay = !state.autoplay;
  localStorage.setItem("autoplay", state.autoplay ? "1" : "0");
  const btn = e.currentTarget;
  btn.classList.toggle("on", state.autoplay);
  btn.setAttribute("aria-pressed", state.autoplay ? "true" : "false");
}

function bindSurface(root) {
  root.querySelectorAll("[data-fav]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const on = !btn.classList.contains("on");
      await api(`/api/videos/${btn.dataset.fav}/favorite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on }),
      });
      btn.classList.toggle("on", on);
      btn.innerHTML = heartIcon(on);
      refreshSources();
    });
  });
  root.querySelectorAll(".thumb[data-sprite]").forEach((thumb) => {
    const sprite = thumb.dataset.sprite;
    if (!sprite) return;
    const frames = frameCount(0, thumb.dataset.frames);
    let timer = null;
    let frame = 0;
    thumb.addEventListener("mouseenter", () => {
      const w = thumb.clientWidth;
      thumb.classList.add("previewing");
      thumb.style.backgroundImage = `url('${sprite}')`;
      thumb.style.backgroundSize = `${w * frames}px 100%`;
      frame = 0;
      timer = setInterval(() => {
        frame = (frame + 1) % frames;
        thumb.style.backgroundPosition = `${-frame * w}px 0`;
      }, 110);
    });
    thumb.addEventListener("mouseleave", () => {
      clearInterval(timer);
      thumb.classList.remove("previewing");
      thumb.style.backgroundSize = "";
      thumb.style.backgroundPosition = "";
      if (thumb.dataset.poster) thumb.style.backgroundImage = `url('${thumb.dataset.poster}')`;
    });
  });
}

async function refreshSources() {
  state.sources = await api("/api/sources");
  renderNav();
  renderSourceList();
}

let renderToken = 0;
async function render() {
  const token = ++renderToken;
  state.route = parseRoute();
  if (state.route.favorites) {
    state.favorites = true;
    localStorage.setItem("favorites", "1");
  }
  renderNav();
  try {
    document.getElementById("history-btn").classList.toggle("on", state.route.name === "history");
    if (state.route.name === "watch") await renderWatch(token);
    else if (state.route.name === "history") await renderHistory(token);
    else await renderBrowse(token);
  } catch (err) {
    if (token !== renderToken) return;
    main.innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
    return;
  }
  if (token !== renderToken) return;
}

document.getElementById("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  state.query = search.value.trim();
  if (state.route.name === "watch") location.hash = "#/";
  else render();
});
search.addEventListener("input", () => {
  state.query = search.value.trim();
  if (state.route.name !== "watch") render();
});

document.getElementById("nav-toggle").addEventListener("click", () => {
  document.body.classList.toggle("nav-collapsed");
  sidebar.classList.toggle("collapsed");
  sidebar.classList.toggle("open");
});

const settings = document.getElementById("settings");
const settingsBtn = document.getElementById("settings-btn");
function setSettings(open) {
  settings.classList.toggle("open", open);
  settingsBtn.setAttribute("aria-expanded", open ? "true" : "false");
  settingsBtn.classList.toggle("on", open);
}

settingsBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  setSettings(!settings.classList.contains("open"));
});
document.addEventListener("click", (e) => {
  if (settings.classList.contains("open") && !e.target.closest("#settings") && !e.target.closest("#settings-btn")) {
    setSettings(false);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") setSettings(false);
});

document.getElementById("source-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;
  const id = btn.dataset.remove;
  const source = state.sources.find((s) => String(s.id) === id);
  if (!confirm(`Remove “${source?.name || "source"}” from the library? Files on disk stay put.`)) return;
  await api(`/api/sources/${id}`, { method: "DELETE" });
  if (state.route.name === "source" && state.route.id === id) location.hash = "#/";
  await refreshSources();
  render();
});

document.getElementById("source-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pathValue = document.getElementById("source-path").value.trim();
  try {
    await api("/api/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathValue }),
    });
    document.getElementById("source-path").value = "";
    document.getElementById("source-error").textContent = "";
    await refreshSources();
    render();
  } catch (err) {
    document.getElementById("source-error").textContent = err.message;
  }
});

window.addEventListener("hashchange", () => {
  state.flushProgress?.();
  state.flushProgress = null;
  state.query = search.value.trim();
  render();
});

let seenLibrary = false;
let libraryStamp = "";

async function pollStatus() {
  const el = document.getElementById("status");
  try {
    const s = await api("/api/status");
    const stamp = `${s.total}:${s.ready}`;
    if (seenLibrary && stamp !== libraryStamp && state.route.name !== "watch") {
      refreshSources();
      render();
    }
    seenLibrary = true;
    libraryStamp = stamp;
    const indexing = s.running?.length > 0 || s.pending > 0;
    if (!indexing) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const bits = [];
    if (s.running?.length === 1) bits.push(`Indexing “${titleFromFile(s.running[0].name)}”`);
    else if (s.running?.length > 1) bits.push(`Indexing ${s.running.length} files`);
    if (s.total) bits.push(`${s.ready} of ${s.total}`);
    document.getElementById("status-text").textContent = bits.join(" · ");
    document.getElementById("status-fill").style.width = `${s.progress || 0}%`;
  } catch {
    el.hidden = true;
  }
}

refreshSources().then(render);
setInterval(pollStatus, 1000);
setInterval(() => {
  if (state.route.name !== "watch") refreshSources();
}, 8000);
