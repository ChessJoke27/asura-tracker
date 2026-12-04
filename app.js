// Asura Tracker – Web-Version (GitHub Pages)
// Katalog: data/catalog.json (wird von der GitHub-Automatik alle 30 Min. aktualisiert)
// Deine Liste: Firebase Firestore (Dokument trackers/<geheime Kennung>) oder – ohne Firebase – nur dieses Gerät.

const CFG = window.TRACKER_CONFIG || {};
const SITE = "https://asurascans.com";
const FB_VERSION = "10.12.2";
const KEY_RE = /^[A-Za-z0-9_-]{24,64}$/;

const $ = s => document.querySelector(s);
const main = $("#main");
function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

// ------------------------------------------------------------ Kennung aus dem Link
let KEY = null;
{
  let k = null;
  try { k = new URLSearchParams(location.search).get("k"); } catch {}
  if (k && KEY_RE.test(k)) lsSet("asura-key", k);
  else k = lsGet("asura-key");
  KEY = k && KEY_RE.test(k) ? k : null;
}
function newKey() {
  const a = new Uint8Array(24); crypto.getRandomValues(a);
  return Array.from(a, b => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[b % 64]).join("");
}
const myLink = () => KEY ? `${location.origin}${location.pathname}?k=${KEY}` : "";

// ------------------------------------------------------------ Speicher
let ITEMS = {};
const SYNC = { pending: false, fromCache: false };
// Schreibvorgänge nicht abwarten: offline würden sie erst bei Verbindung „fertig“.
const bg = p => Promise.resolve(p).catch(e => { console.error(e); toast("Fehler beim Speichern: " + (e.code || e.message)); });
let store = null;

async function makeStore(onChange) {
  if (CFG.firebase && CFG.firebase.apiKey && KEY) {
    try {
      const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app.js`);
      const fs = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-firestore.js`);
      const app = initializeApp(CFG.firebase);
      let db;
      try {  // Offline-Speicher: Liste ist auch ohne Internet da, Änderungen werden später hochgeladen
        db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
      } catch (e) { console.warn("Kein Offline-Speicher", e); db = fs.getFirestore(app); }
      const ref = fs.doc(db, "trackers", KEY);
      fs.onSnapshot(ref, { includeMetadataChanges: true }, snap => {
        SYNC.pending = snap.metadata.hasPendingWrites;
        SYNC.fromCache = snap.metadata.fromCache;
        onChange((snap.exists() && snap.data().items) || {});
      }, err => { toast("Verbindung zur Datenbank fehlgeschlagen: " + err.code); });
      return {
        kind: "firebase",
        set: (slug, obj) => fs.setDoc(ref, { items: { [slug]: obj }, updated: fs.serverTimestamp() }, { merge: true }),
        del: slug => fs.updateDoc(ref, new fs.FieldPath("items", slug), fs.deleteField()),
        setMany: objs => fs.setDoc(ref, { items: objs, updated: fs.serverTimestamp() }, { merge: true }),
        delMany: slugs => slugs.length ? fs.updateDoc(ref, ...slugs.flatMap(sl => [new fs.FieldPath("items", sl), fs.deleteField()])) : null,
      };
    } catch (e) {
      console.error(e);
      toast("Firebase nicht erreichbar – speichere vorerst nur auf diesem Gerät");
    }
  }
  const LKEY = "asura-items";
  const read = () => { try { return JSON.parse(lsGet(LKEY) || "{}"); } catch { return {}; } };
  const write = obj => { lsSet(LKEY, JSON.stringify(obj)); onChange(obj); };
  setTimeout(() => onChange(read()), 0);
  window.addEventListener("storage", e => { if (e.key === LKEY) onChange(read()); });
  return {
    kind: "local",
    set: async (slug, obj) => { const all = read(); all[slug] = obj; write(all); },
    del: async slug => { const all = read(); delete all[slug]; write(all); },
    setMany: async objs => { write({ ...read(), ...objs }); },
    delMany: async slugs => { const all = read(); slugs.forEach(sl => delete all[sl]); write(all); },
  };
}

// Einträge: { c: Kategorie, p: Priorität, r: gelesen bis, n: Notiz, s: gesehener Status, a: hinzugefügt (ms),
//             m: 1 = manuell (nicht auf Asura), t: Titel, l: Link }
const saveItem = (slug, patch) => {
  const obj = { ...(ITEMS[slug] || {}), ...patch };
  ITEMS[slug] = obj; render();
  bg(store.set(slug, obj));
};

// Ändert mehrere Einträge auf einmal (patchFn bekommt slug + alten Eintrag, gibt Änderungen zurück oder null = löschen)
// und bietet anschließend „Rückgängig“ an.
async function changeMany(slugs, patchFn, message) {
  const before = {};
  const sets = {}, dels = [];
  for (const slug of slugs) {
    if (!ITEMS[slug]) continue;
    before[slug] = ITEMS[slug];
    const patch = patchFn(slug, ITEMS[slug]);
    if (patch === null) { dels.push(slug); delete ITEMS[slug]; }
    else { sets[slug] = { ...ITEMS[slug], ...patch }; ITEMS[slug] = sets[slug]; }
  }
  render();
  if (Object.keys(sets).length) bg(store.setMany(sets));
  if (dels.length) bg(store.delMany(dels));
  if (message) toast(message, () => restore(before));
}
async function restore(before) {
  for (const [slug, obj] of Object.entries(before)) ITEMS[slug] = obj;
  render();
  bg(store.setMany(before)); toast("Rückgängig gemacht");
}

// ------------------------------------------------------------ Katalog
let CAT = { updated: 0, series: [] };
let BY_SLUG = new Map();

async function loadCatalog() {
  try {
    const r = await fetch(`data/catalog.json?t=${Math.floor(Date.now() / 120000)}`, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    CAT = await r.json();
    BY_SLUG = new Map(CAT.series.map(x => [x.s, x]));
    for (const x of CAT.series) x._norm = [x.t, ...(x.a || [])].map(norm).filter(Boolean);
  } catch (e) {
    console.warn("Katalog", e);
    if (!CAT.series.length) toast("Katalog noch nicht verfügbar – die Automatik läuft evtl. gerade zum ersten Mal.");
  }
  render();
}

const norm = t => (t || "").toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9]+/g, " ").trim();
function expandAbove(ranges, read) {
  const out = [];
  for (const seg of ranges || []) {
    if (Array.isArray(seg)) {
      const [a, b] = seg;
      if (b <= read) continue;
      for (let n = Math.max(a, Math.floor(read) + 1); n <= b; n++) out.push(n);
    } else if (seg > read) out.push(seg);
  }
  return out.sort((x, y) => x - y);
}
function maxNum(ranges) {
  let m = null;
  for (const seg of ranges || []) { const v = Array.isArray(seg) ? seg[1] : seg; if (m === null || v > m) m = v; }
  return m;
}

// Baut aus Eintrag + Katalog das, was eine Karte anzeigt.
function view(slug) {
  const e = ITEMS[slug];
  const it = {
    slug, category: e.c || "reading", priority: e.p || 2, note: e.n || "", added: e.a || 0,
    source: e.m ? "manual" : "asura", unread: 0, locked: [], last_read: e.r || 0,
  };
  if (e.m) {
    it.title = e.t || slug; it.link = e.l || "";
    const want = norm(it.title);
    const match = want && CAT.series.find(x => x._norm.includes(want) || (want.length > 6 && x._norm.some(n => n.includes(want))));
    if (match && !ITEMS[match.s]) it.asura_match = { slug: match.s, title: match.t, chapter_count: match.cc, cover: match.c };
    it.cover = it.asura_match?.cover;
    return it;
  }
  const x = BY_SLUG.get(slug);
  if (!x) { it.title = e.t || slug; it.error = CAT.series.length ? "Nicht (mehr) im Asura-Katalog" : ""; it.url = `${SITE}/comics/${slug}`; return it; }
  const now = Date.now();
  const lockedSet = new Map((x.r || []).filter(c => c[3] || (c[2] && c[2] * 1000 > now)).map(c => [c[0], c]));
  const above = expandAbove(x.n, it.last_read);
  const free = above.filter(n => !lockedSet.has(n));
  const freeRecent = (x.r || []).filter(c => c[0] > it.last_read && !lockedSet.has(c[0]));
  const latest = maxNum(x.n);
  // höchstes frei lesbares Chapter (gesperrt sind immer nur die neuesten)
  const tail = expandAbove(x.n, Math.max(0, (latest || 0) - 50)).filter(n => !lockedSet.has(n));
  Object.assign(it, {
    title: x.t, cover: x.c, url: SITE + x.u, status: x.st,
    latest,
    latest_free_total: tail.length ? tail[tail.length - 1] : 0,
    chapter_count: x.cc,
    unread: free.length,
    next: free[0] ?? null,
    latest_free: free.length ? free[free.length - 1] : null,
    newest_unread_at: free.length ? ((freeRecent[0]?.[1] || x.lc) * 1000) : null,
    last_chapter_at: x.lc ? x.lc * 1000 : null,
    locked: [...lockedSet.values()].filter(c => c[0] > it.last_read).sort((a, b) => a[0] - b[0])
      .map(c => ({ number: c[0], until: c[2] ? c[2] * 1000 : null, premium: !!c[3] })),
    status_alert: e.s && e.s !== "unknown" && x.st && x.st !== "unknown" && e.s !== x.st ? { from: e.s, to: x.st } : null,
  });
  return it;
}
function latestFreeOf(slug) { return view(slug).latest_free_total || 0; }

// ------------------------------------------------------------ Texte & Helfer
let tab = lsGet("tab") || "reading";
let selectMode = false;
const selected = new Set();
let filterText = "";
let openSlug = null;
const finders = {};
const closedSections = new Set(JSON.parse(lsGet("closed") || '["uptodate","finished"]'));

const CATS = [
  { id: "reading", label: "Lesen", short: "Lesen" },
  { id: "unknown", label: "Wiedereinstieg", short: "Einstieg" },
  { id: "planned", label: "Merkliste", short: "Merkliste" },
  { id: "dropped", label: "Abgebrochen", short: "Abgebrochen" },
];
const PRIOS = [{ v: 1, s: "★★★", l: "Top" }, { v: 2, s: "★★", l: "Normal" }, { v: 3, s: "★", l: "Nebenbei" }];
const STATUS_DE = { ongoing: "Laufend", completed: "Abgeschlossen", hiatus: "Pause", dropped: "Eingestellt", cancelled: "Eingestellt", season_end: "Staffelende" };
const statusDe = s => STATUS_DE[s] || s;
const FINISHED = ["completed", "dropped", "cancelled"];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => n == null ? "–" : String(n);
const rtf = new Intl.RelativeTimeFormat("de", { numeric: "auto" });
function ago(ms) {
  if (!ms) return "";
  const diff = (ms - Date.now()) / 1000;
  const steps = [[60, "second", 1], [3600, "minute", 60], [86400, "hour", 3600], [604800, "day", 86400], [2592000, "week", 604800], [31536000, "month", 2592000], [Infinity, "year", 31536000]];
  for (const [lim, unit, d] of steps) if (Math.abs(diff) < lim) return rtf.format(Math.round(diff / d), unit);
}
function clock(ms) {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return (sameDay ? "heute " : d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" }) + " ") +
    d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}
const chapterUrl = (it, n) => `${it.url}/chapter/${n}`;
const stars = p => (PRIOS.find(x => x.v === p) || PRIOS[1]).s;
function toast(msg, undo) {
  const t = $("#toast");
  t.innerHTML = esc(msg) + (undo ? ` <button class="undo">Rückgängig</button>` : "");
  t.classList.toggle("has-undo", !!undo);
  t.classList.add("show");
  if (undo) t.querySelector(".undo").onclick = () => { t.classList.remove("show"); undo(); };
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), undo ? 6000 : 2800);
}
function slugFromInput(text) {
  text = (text || "").trim();
  const m = text.match(/\/(?:comics|series)\/([^/?#]+)/);
  return (m ? m[1] : text).replace(/-[0-9a-f]{8}$/, "").trim().toLowerCase();
}
function chapterFromInput(text) { const m = (text || "").match(/\/chapter\/([\d.]+)/); return m ? parseFloat(m[1]) : null; }

// ------------------------------------------------------------ Aktionen
function addSeries(input, { lastRead = null, category = "reading", priority = 2, note } = {}) {
  const slug = slugFromInput(input);
  const x = BY_SLUG.get(slug);
  if (!x) throw new Error(`„${input}“ nicht im Asura-Katalog gefunden`);
  if (lastRead === null) lastRead = chapterFromInput(input);
  const prev = ITEMS[slug];
  const obj = { ...(prev || { a: Date.now() }), c: category, p: priority, s: x.st };
  if (note !== undefined) obj.n = note;
  if (lastRead === null) lastRead = prev?.r ?? null;
  if (lastRead === null) {
    ITEMS[slug] = obj;  // vorläufig, damit latestFreeOf rechnen kann
    lastRead = (category === "reading" || category === "dropped") ? latestFreeOf(slug) : 0;
  }
  obj.r = lastRead;
  saveItem(slug, obj);
  return { slug, title: x.t, category };
}

function addManual(title, link = "", note = "", priority = 2) {
  title = title.trim();
  if (!title) throw new Error("Titel fehlt");
  const want = norm(title);
  const hit = CAT.series.find(x => x._norm.includes(want));
  if (hit && ITEMS[hit.s]) throw new Error(`„${hit.t}“ ist schon in deiner Liste`);
  const slug = "manual-" + (want.replace(/ /g, "-") || Date.now());
  if (ITEMS[slug]) throw new Error("Steht schon auf deiner Merkliste");
  saveItem(slug, { m: 1, t: title, l: link.trim(), n: note.trim(), c: "planned", p: priority, a: Date.now() });
  return { slug, found: !!hit };
}

async function adopt(slug) {
  const it = view(slug);
  if (!it.asura_match) return;
  const target = it.asura_match.slug;
  if (!ITEMS[target]) {
    const x = BY_SLUG.get(target);
    saveItem(target, { c: "planned", p: it.priority, r: 0, n: it.note, s: x?.st, a: Date.now() });
  }
  delete ITEMS[slug]; render(); bg(store.del(slug));
}

// ------------------------------------------------------------ Karten
function coverHtml(it) {
  const img = it.cover
    ? `<img class="cover" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'" src="${esc(it.cover)}" alt="">`
    : `<div class="nocover">${esc((it.title || "?").trim()[0] || "?")}</div>`;
  return it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${img}</a>` : img;
}
function editPanel(it) {
  return `<div class="panel edit">
    <div class="row"><span class="lbl">Kategorie</span><div class="seg">${CATS.map(c =>
      `<button data-act="cat" data-v="${c.id}" class="${it.category === c.id ? "on" : ""}">${c.short}</button>`).join("")}</div></div>
    <div class="row"><span class="lbl">Priorität</span><div class="seg">${PRIOS.map(p =>
      `<button data-act="prio" data-v="${p.v}" class="${it.priority === p.v ? "on" : ""}"><span class="s">${p.s}</span> ${p.l}</button>`).join("")}</div></div>
    ${it.source === "manual" ? "" : `<div class="row"><span class="lbl">Gelesen bis</span>
      <button class="btn small" data-act="minus" title="Ein Chapter zurück">−1</button>
      <input type="number" step="any" min="0" inputmode="decimal" class="lastread" value="${esc(it.last_read)}">
      <button class="btn small" data-act="plus" title="Ein Chapter weiter">+1</button>
      <button class="btn small primary" data-act="save">Speichern</button></div>`}
    <textarea class="notefield" placeholder="Notiz (z. B. warum abgebrochen, wer es empfohlen hat …)">${esc(it.note)}</textarea>
    <div class="row">
      <button class="btn small" data-act="savenote">Notiz speichern</button>
      ${it.url ? `<a class="btn small" href="${esc(it.url)}" target="_blank" rel="noopener">Auf Asura öffnen</a>` : ""}
      ${it.link ? `<a class="btn small" href="${esc(it.link)}" target="_blank" rel="noopener">Link öffnen</a>` : ""}
      <button class="btn small danger" data-act="remove">Entfernen</button>
    </div>
  </div>`;
}
function shell(it, cls, bodyHtml, actionsHtml, extraPanel = "") {
  const sel = selectMode ? (selected.has(it.slug) ? "selectable selected" : "selectable") : "";
  return `<div class="card ${cls} ${sel} ${openSlug === it.slug && !selectMode ? "open" : ""} ${finders[it.slug] && !selectMode ? "finding" : ""}" data-slug="${esc(it.slug)}">
    <div class="coverwrap">${coverHtml(it)}${selectMode ? `<span class="check">${selected.has(it.slug) ? "✓" : ""}</span>` : ""}</div>
    <div class="info">
      ${bodyHtml}
      ${it.note ? `<div class="note">„${esc(it.note)}“</div>` : ""}
      ${it.error ? `<div class="err">${esc(it.error)}</div>` : ""}
      <div class="actions">${actionsHtml}<button class="btn ghost" data-act="toggle" aria-label="Bearbeiten">⋯</button></div>
    </div>
    ${extraPanel}
    ${editPanel(it)}
  </div>`;
}
function titleRow(it, badge = "") {
  const showStars = it.category === "reading" || it.category === "planned";
  return `<div class="title"><span>${esc(it.title)}</span>${showStars ? `<span class="stars" title="Priorität">${stars(it.priority)}</span>` : ""}${badge}</div>`;
}
const statusPill = it => it.status ? `<span class="pill ${esc(it.status)}">${esc(statusDe(it.status))}</span>` : "";

function cardReading(it) {
  const isNew = it.unread > 0, alert = it.status_alert;
  const line = isNew
    ? `<span>Gelesen bis ${fmt(it.last_read)}</span><span>Neu: Ch. ${fmt(it.next)}${it.unread > 1 ? "–" + fmt(it.latest_free) : ""}</span>`
    : `<span>Ch. ${fmt(it.last_read)} von ${fmt(it.latest)}</span>`;
  const when = it.newest_unread_at || it.last_chapter_at;
  const locks = it.locked.length ? `<div class="lock">🔒 ${it.locked.map(l => `Ch. ${fmt(l.number)}` + (l.premium ? " (Premium)" : l.until ? ` frei ab ${clock(l.until)}` : "")).join(" · ")}</div>` : "";
  let alertHtml = "";
  if (alert) {
    const txt = alert.to === "completed"
      ? (isNew ? `Abgeschlossen! Noch ${it.unread} Chapter bis zum Ende.` : "Abgeschlossen – und du hast alles gelesen 🎉")
      : `Status geändert: ${statusDe(alert.from)} → ${statusDe(alert.to)}`;
    alertHtml = `<div class="alertline">${esc(txt)}</div>`;
  }
  return shell(it, `${isNew ? "new" : ""} ${alert ? "alert" : ""}`,
    titleRow(it, isNew ? `<span class="badge">+${it.unread}</span>` : "") + alertHtml +
    `<div class="meta">${line}${statusPill(it)}${when ? `<span>${esc(ago(when))}</span>` : ""}</div>` + locks,
    (isNew ? `<a class="btn primary" data-act="next" href="${esc(chapterUrl(it, it.next))}" target="_blank" rel="noopener">▶ Ch. ${fmt(it.next)} lesen</a>
              <button class="btn" data-act="readall">✓ Alle gelesen</button>` : "") +
    (alert ? `<button class="btn" data-act="dismiss">OK</button>` : ""));
}

function cardUnknown(it) {
  const total = it.latest_free_total || it.latest || 0;
  const f = finders[it.slug];
  let finder = "";
  if (f) {
    const done = f.hi - f.lo <= 1;
    const mid = Math.floor((f.lo + f.hi) / 2);
    const left = Math.max(0, Math.ceil(Math.log2(Math.max(1, f.hi - f.lo))));
    const pct = Math.round(100 * f.steps / Math.max(1, f.steps + left));
    finder = `<div class="panel find"><div class="finder">
      <div class="progress"><div style="width:${done ? 100 : pct}%"></div></div>
      ${done
        ? `<div class="big">${f.lo === 0 ? "Sieht so aus, als hättest du noch <b>gar nicht</b> angefangen." : `Du warst bei <b>Chapter ${f.lo}</b>.`}</div>
           <div class="row"><button class="btn green" data-act="takefound" data-v="${f.lo}">Übernehmen &amp; zu „Lesen“</button>
           <button class="btn small ghost" data-act="findstop">Abbrechen</button></div>`
        : `<div class="big">Öffne <b>Chapter ${mid}</b> und schau kurz rein. Kennst du es?</div>
           <div class="row"><a class="btn" href="${esc(chapterUrl(it, mid))}" target="_blank" rel="noopener">Ch. ${mid} öffnen ↗</a></div>
           <div class="row"><button class="btn green" data-act="findyes">✓ Schon gelesen</button>
           <button class="btn" data-act="findno">✗ Kenn ich nicht</button>
           <button class="btn small ghost" data-act="findstop">Abbrechen</button></div>
           <div class="hint">Noch ca. ${left} ${left === 1 ? "Schritt" : "Schritte"} (Bereich: Ch. ${f.lo + 1}–${f.hi - 1})</div>`}
    </div></div>`;
  }
  return shell(it, "",
    titleRow(it) + `<div class="meta"><span>${fmt(total)} Chapter verfügbar</span>${statusPill(it)}</div>`,
    `<button class="btn primary" data-act="findstart">🔍 Stand suchen</button>
     <a class="btn" data-act="fromstart" href="${esc(chapterUrl(it, 1))}" target="_blank" rel="noopener">Von vorne</a>
     <span class="known-row"><input type="number" step="any" min="0" inputmode="decimal" class="known" placeholder="Ch. …" aria-label="Ich weiß meinen Stand">
     <button class="btn small" data-act="takeknown" title="Diesen Stand übernehmen">✓</button></span>`,
    finder);
}

function cardPlanned(it) {
  if (it.source === "manual") {
    const m = it.asura_match;
    return shell(it, m ? "found" : "",
      titleRow(it) +
      (m ? `<div class="goodline">Jetzt auf Asura: „${esc(m.title)}“${m.chapter_count ? ` · ${m.chapter_count} Chapter` : ""}</div>`
         : `<div class="meta"><span>Noch nicht auf Asura</span></div>`),
      m ? `<button class="btn green" data-act="adopt">Übernehmen</button>` : (it.link ? `<a class="btn" href="${esc(it.link)}" target="_blank" rel="noopener">Link ↗</a>` : ""));
  }
  const total = it.latest_free_total || it.latest || 0;
  return shell(it, "",
    titleRow(it) + `<div class="meta"><span>${fmt(total)} Chapter</span>${statusPill(it)}${it.last_chapter_at ? `<span>zuletzt ${esc(ago(it.last_chapter_at))}</span>` : ""}</div>`,
    it.url ? `<a class="btn primary" data-act="start" href="${esc(chapterUrl(it, 1))}" target="_blank" rel="noopener">▶ Mit Ch. 1 anfangen</a>` : "");
}

function cardDropped(it) {
  return shell(it, "muted",
    titleRow(it) + `<div class="meta"><span>Abgebrochen bei Ch. ${fmt(it.last_read)} von ${fmt(it.latest)}</span>${statusPill(it)}</div>` +
    (it.unread ? `<div class="hint">${it.unread} neue Chapter seitdem</div>` : ""),
    `<button class="btn" data-act="resume">↺ Wieder aufnehmen</button>`);
}

// ------------------------------------------------------------ Darstellung
function section(id, title, items, renderFn, { emptyHtml = "", toggle = true, prioSeparators = false } = {}) {
  if (!items.length && !emptyHtml) return "";
  const closed = toggle && closedSections.has(id);
  let body = "";
  if (!items.length) body = emptyHtml;
  else if (prioSeparators && new Set(items.map(i => i.priority)).size > 1) {
    for (const p of PRIOS) {
      const group = items.filter(i => i.priority === p.v);
      if (group.length) body += `<div class="prio-sep">${p.s} ${p.l}</div>` + group.map(renderFn).join("");
    }
  } else body = items.map(renderFn).join("");
  return `<h2 class="${toggle ? "toggle" : ""} ${closed ? "closed" : ""}" data-sec="${id}">${title}<span class="count">${items.length}</span></h2>
          <div class="list">${body}</div>`;
}
const byTime = (a, b) => (b.newest_unread_at || b.last_chapter_at || 0) - (a.newest_unread_at || a.last_chapter_at || 0);
const byPrioTime = (a, b) => (a.priority - b.priority) || byTime(a, b);
const byTitle = (a, b) => (a.title || "").localeCompare(b.title || "", "de");
let LIST = [];

function renderTabs() {
  const cnt = c => LIST.filter(i => i.category === c).length;
  const newCount = LIST.filter(i => i.category === "reading" && i.unread > 0).length;
  const found = LIST.filter(i => i.category === "planned" && i.asura_match).length;
  $("#tabs").innerHTML = CATS.map(c => {
    let n = `<span class="n">${cnt(c.id)}</span>`;
    if (c.id === "reading" && newCount) n = `<span class="n hot">${newCount} neu</span>`;
    if (c.id === "planned" && found) n = `<span class="n good">${found} gefunden</span>`;
    return `<button class="tab ${tab === c.id ? "active" : ""}" data-tab="${c.id}">${c.short}${n}</button>`;
  }).join("");
}

function connNote() {
  if (!store) return "";
  if (store.kind === "firebase") {
    if (!navigator.onLine) return `<div class="conn offline">📴 Offline – alles funktioniert weiter. ${SYNC.pending ? "Deine Änderungen werden hochgeladen, sobald du wieder Internet hast." : "Asura-Stand " + (CAT.updated ? ago(CAT.updated * 1000) : "unbekannt") + "."}</div>`;
    if (SYNC.pending) return `<div class="conn">⏳ Änderungen werden gespeichert …</div>`;
    return "";
  }
  const why = !CFG.firebase ? "Noch keine Online-Datenbank eingerichtet"
    : !KEY ? "Noch keine Liste verknüpft – unter ⚙ eine anlegen" : "Datenbank nicht erreichbar";
  return `<div class="conn warn">⚠️ ${why}: deine Liste wird nur auf diesem Gerät gespeichert.</div>`;
}

function matchesFilter(it) {
  if (!filterText) return true;
  const f = norm(filterText);
  return norm(it.title).includes(f) || norm(it.note).includes(f) || norm(it.slug).includes(f);
}

function render() {
  if (!store) return;
  LIST = Object.keys(ITEMS).map(view);
  for (const s of [...selected]) if (!ITEMS[s]) selected.delete(s);
  renderBulkBar();
  const reading = LIST.filter(i => i.category === "reading");
  const totalNew = reading.reduce((a, i) => a + i.unread, 0);
  const t = CAT.updated ? `Asura-Stand ${ago(CAT.updated * 1000)}` : "Katalog lädt …";
  $("#sub").textContent = `${totalNew} neue Chapter · ${t}`;
  document.title = totalNew ? `(${totalNew}) Asura Tracker` : "Asura Tracker";
  renderTabs();

  const allMine = LIST.filter(i => i.category === tab);
  const mine = allMine.filter(matchesFilter);
  let html = connNote();
  if (filterText) html += `<div class="filterinfo">${mine.length} von ${allMine.length} Serien passen zu „${esc(filterText)}“ <button class="btn small ghost" data-clearfilter>✕ Filter löschen</button></div>`;
  if (!LIST.length) {
    html += `<div class="empty"><b>Noch keine Serien</b>Tippe auf <b style="display:inline">+</b>, um deine Manhwa hinzuzufügen –
      oder importiere unter ⚙ deine Liste aus der alten PC-Version.</div>`;
  } else if (tab === "reading") {
    const reading = mine;
    const alerts = reading.filter(i => i.status_alert && !i.unread).sort(byPrioTime);
    const fresh = reading.filter(i => i.unread > 0).sort(byPrioTime);
    if (fresh.length && !selectMode && !filterText) html += `<button class="tripbtn" id="tripopen">🧳 Für die Fahrt vorbereiten <span>${fresh.reduce((a, i) => a + i.unread, 0)} ungelesene Chapter in ${fresh.length} Serien</span></button>`;
    const rest = reading.filter(i => !i.unread && !i.status_alert);
    html +=
      section("alerts", "Neuigkeiten", alerts, cardReading, { toggle: false }) +
      section("new", "Neue Chapter", fresh, cardReading, { toggle: false, prioSeparators: true,
        emptyHtml: `<div class="allclear">Alles gelesen ✨ Nichts Neues bei deinen Serien.</div>` }) +
      section("uptodate", "Auf dem neuesten Stand", rest.filter(i => !FINISHED.includes(i.status)).sort(byPrioTime), cardReading) +
      section("finished", "Beendet &amp; durchgelesen", rest.filter(i => FINISHED.includes(i.status)).sort(byTitle), cardReading);
  } else if (tab === "unknown") {
    html += `<p class="intro">Serien, bei denen du deinen Stand nicht mehr weißt. „Stand suchen“ schlägt ein Chapter in der Mitte vor – du sagst nur, ob du es kennst. So findest du deine Stelle in wenigen Schritten.</p>` +
      section("unknown", "Wiedereinstieg", mine.sort(byTitle), cardUnknown, { toggle: false,
        emptyHtml: `<div class="allclear">Keine Serien mit unbekanntem Stand.</div>` });
  } else if (tab === "planned") {
    const found = mine.filter(i => i.asura_match);
    const onAsura = mine.filter(i => i.source !== "manual").sort((a, b) => (a.priority - b.priority) || byTitle(a, b));
    const waiting = mine.filter(i => i.source === "manual" && !i.asura_match).sort((a, b) => (a.priority - b.priority) || byTitle(a, b));
    html += `<p class="intro">Serien, die du anfangen willst. Titel, die es noch nicht auf Asura gibt, werden bei jeder Katalog-Aktualisierung gesucht.</p>` +
      section("found", "Neu auf Asura gefunden", found, cardPlanned, { toggle: false }) +
      section("onasura", "Auf Asura verfügbar", onAsura, cardPlanned, { toggle: false, prioSeparators: true }) +
      section("waiting", "Noch nicht auf Asura", waiting, cardPlanned, { toggle: false }) +
      (mine.length ? "" : `<div class="allclear" style="margin-top:16px">Deine Merkliste ist leer.</div>`);
  } else if (tab === "dropped") {
    html += `<p class="intro">Abgebrochene Serien – dein Stand bleibt gespeichert, sie tauchen aber nicht bei „Neue Chapter“ auf.</p>` +
      section("dropped", "Abgebrochen", mine.sort(byTitle), cardDropped, { toggle: false,
        emptyHtml: `<div class="allclear">Nichts abgebrochen.</div>` });
  }
  // Eingaben in offenen Karten nicht beim Neuzeichnen verlieren
  const focused = document.activeElement?.closest?.(".card") && document.activeElement.matches("input, textarea");
  if (focused) return;
  main.innerHTML = html;
  document.body.classList.toggle("selecting", selectMode);
}

// ------------------------------------------------------------ Interaktion
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  tab = b.dataset.tab; lsSet("tab", tab); openSlug = null; render(); window.scrollTo(0, 0);
});

main.addEventListener("click", async e => {
  if (e.target.closest("[data-clearfilter]")) { setFilter(""); return; }
  if (e.target.closest("#tripopen")) { openTrip(); return; }
  if (selectMode) {
    const h2 = e.target.closest("h2");
    if (h2) {  // ganzen Abschnitt auswählen / abwählen
      const slugs = [...h2.nextElementSibling.querySelectorAll(".card")].map(c => c.dataset.slug);
      const all = slugs.every(sl => selected.has(sl));
      slugs.forEach(sl => all ? selected.delete(sl) : selected.add(sl));
      render(); return;
    }
    const c = e.target.closest(".card");
    if (c) { e.preventDefault(); toggleSelect(c.dataset.slug); }
    return;
  }
  const h = e.target.closest("h2.toggle");
  if (h) {
    const id = h.dataset.sec;
    closedSections.has(id) ? closedSections.delete(id) : closedSections.add(id);
    lsSet("closed", JSON.stringify([...closedSections])); h.classList.toggle("closed"); return;
  }
  const el = e.target.closest("[data-act]"); if (!el) return;
  const cardEl = el.closest(".card"); if (!cardEl) return;
  const slug = cardEl.dataset.slug;
  const it = view(slug);
  const act = el.dataset.act, v = el.dataset.v;
  const upd = patch => saveItem(slug, patch);
  try {
    switch (act) {
      case "toggle": openSlug = openSlug === slug ? null : slug; cardEl.classList.toggle("open"); return;
      case "next": changeMany([slug], () => ({ r: it.next }), `${it.title}: Ch. ${fmt(it.next)} gelesen`); return;
      case "readall": await changeMany([slug], () => ({ r: Math.max(it.latest_free_total || 0, it.last_read) }), `${it.title}: alles gelesen ✓`); return;
      case "dismiss": await upd({ s: BY_SLUG.get(slug)?.st }); return;
      case "cat": openSlug = null; await changeMany([slug], () => ({ c: v }), `${it.title} → ${CATS.find(c => c.id === v).label}`); return;
      case "prio": await upd({ p: +v }); toast(`Priorität: ${PRIOS.find(p => p.v === +v).l}`); return;
      case "save": openSlug = null; await changeMany([slug], () => ({ r: parseFloat(cardEl.querySelector(".lastread").value) || 0 }), "Stand gespeichert"); return;
      case "minus": case "plus": {
        const inp = cardEl.querySelector(".lastread");
        inp.value = Math.max(0, Math.floor((parseFloat(inp.value) || 0) + (act === "plus" ? 1 : -1))); return;
      }
      case "savenote": await upd({ n: cardEl.querySelector(".notefield").value.trim() }); toast("Notiz gespeichert"); return;
      case "remove": openSlug = null; await changeMany([slug], () => null, `„${it.title}“ entfernt`); return;
      case "resume": await changeMany([slug], () => ({ c: "reading" }), `${it.title}: wieder bei „Lesen“`); return;
      case "start": case "fromstart": changeMany([slug], () => ({ c: "reading", r: 1 }), `${it.title}: Ch. 1 gelesen – jetzt unter „Lesen“`); return;
      case "adopt": await adopt(slug); toast("Übernommen – jetzt mit Asura verknüpft"); return;
      case "takeknown": {
        const n = parseFloat(cardEl.querySelector(".known").value);
        if (isNaN(n)) { toast("Bitte Chapter-Nummer eingeben"); return; }
        document.activeElement?.blur();
        await changeMany([slug], () => ({ c: "reading", r: n }), `Stand Ch. ${n} – jetzt unter „Lesen“`); return;
      }
      case "findstart": finders[slug] = { lo: 0, hi: Math.floor(it.latest_free_total || it.latest || 1) + 1, steps: 0 }; render(); return;
      case "findyes": { const f = finders[slug]; f.lo = Math.floor((f.lo + f.hi) / 2); f.steps++; render(); return; }
      case "findno": { const f = finders[slug]; f.hi = Math.floor((f.lo + f.hi) / 2); f.steps++; render(); return; }
      case "findstop": delete finders[slug]; render(); return;
      case "takefound": delete finders[slug]; await changeMany([slug], () => ({ c: "reading", r: +v }), `Stand Ch. ${v} – jetzt unter „Lesen“`); return;
    }
  } catch (err) { console.error(err); toast("Fehler beim Speichern: " + (err.code || err.message)); }
});

$("#reload").onclick = async () => { await loadCatalog(); toast(CAT.updated ? `Asura-Stand ${ago(CAT.updated * 1000)}` : "Katalog noch nicht da"); };

// ------------------------------------------------------------ Für die Fahrt
// Merkt sich pro Gerät, was schon in Asura Offline geladen ist (bis zu welchem Chapter).
const tripDone = (() => { try { return JSON.parse(lsGet("trip-done") || "{}"); } catch { return {}; } })();
const saveTrip = () => lsSet("trip-done", JSON.stringify(tripDone));
function renderTrip() {
  const items = LIST.filter(i => i.category === "reading" && i.unread > 0).sort(byPrioTime);
  const isDone = it => (tripDone[it.slug] || 0) >= (it.latest_free || 0);
  const open = items.filter(i => !isDone(i));
  const chapters = open.reduce((a, i) => a + i.unread, 0);
  let body = `<div class="tripsum">
      <div><b>${open.length ? `Noch ${open.length} ${open.length === 1 ? "Serie" : "Serien"} herunterladen` : "Alles geladen ✓"}</b>
        <div class="hint">${open.length ? `${chapters} ungelesene Chapter` : "Gute Fahrt! 📖"} · ${items.length - open.length} von ${items.length} erledigt</div></div>
      <a class="btn primary" href="https://asura.gg" target="_blank" rel="noopener">Asura Offline öffnen ↗</a>
    </div>
    <ol class="tripsteps">
      <li>Im <b>WLAN</b> Asura Offline öffnen (Premium-Login) und die Serien unten herunterladen.</li>
      <li>Hier jeweils abhaken – kommt später ein neues Chapter dazu, ist der Haken wieder weg.</li>
      <li>Einmal im <b>Flugmodus</b> testen, ob alles lesbar ist.</li>
    </ol>`;
  let last = null;
  for (const it of items) {
    if (it.priority !== last) { last = it.priority; body += `<div class="prio-sep">${stars(it.priority)} ${PRIOS.find(p => p.v === it.priority)?.l}</div>`; }
    const done = isDone(it);
    body += `<label class="triprow ${done ? "done" : ""}" data-slug="${esc(it.slug)}">
      <input type="checkbox" ${done ? "checked" : ""}>
      ${it.cover ? `<img src="${esc(it.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">` : `<span class="nocover small"></span>`}
      <span class="tripinfo"><b>${esc(it.title)}</b>
        <span class="hint">Ch. ${fmt(it.next)}${it.unread > 1 ? "–" + fmt(it.latest_free) : ""} · ${it.unread} ${it.unread === 1 ? "Chapter" : "Chapter"}${it.locked.length ? ` · 🔒 ${it.locked.length} noch gesperrt` : ""}</span></span>
      <a class="btn small ghost" href="${esc(it.url)}" target="_blank" rel="noopener" title="Serie auf Asura öffnen">↗</a>
    </label>`;
  }
  body += `<div class="row" style="margin-top:12px"><button class="btn small" id="tripcopy">Liste kopieren</button>
    <button class="btn small ghost" id="tripreset">Haken zurücksetzen</button></div>`;
  $("#trip-body").innerHTML = body;
}
function openTrip() { renderTrip(); openSheet($("#tripsheet")); }
$("#trip-body").addEventListener("click", e => {
  if (e.target.closest("a")) return;
  if (e.target.id === "tripcopy") {
    const items = LIST.filter(i => i.category === "reading" && i.unread > 0).sort(byPrioTime);
    const text = items.map(i => `${stars(i.priority)} ${i.title}: Ch. ${fmt(i.next)}${i.unread > 1 ? "–" + fmt(i.latest_free) : ""} (${i.unread})`).join("\n");
    navigator.clipboard?.writeText(text).then(() => toast("Liste kopiert"), () => toast("Kopieren nicht möglich"));
    return;
  }
  if (e.target.id === "tripreset") { for (const k in tripDone) delete tripDone[k]; saveTrip(); renderTrip(); return; }
  const row = e.target.closest(".triprow"); if (!row) return;
  if (e.target.tagName !== "INPUT") return;  // Label-Klick löst Checkbox aus
  const it = LIST.find(i => i.slug === row.dataset.slug);
  if (e.target.checked) tripDone[it.slug] = it.latest_free || it.latest || 0; else delete tripDone[it.slug];
  saveTrip(); renderTrip();
});

// ------------------------------------------------------------ Mehrere auswählen
function setSelectMode(on, first) {
  selectMode = on; selected.clear();
  if (on && first) selected.add(first);
  openSlug = null; render();
}
function toggleSelect(slug) {
  selected.has(slug) ? selected.delete(slug) : selected.add(slug);
  if (!selected.size) { setSelectMode(false); return; }
  render();
}
function visibleSlugs() { return [...main.querySelectorAll(".card")].map(c => c.dataset.slug); }

function renderBulkBar() {
  const bar = $("#bulkbar");
  bar.classList.toggle("show", selectMode);
  $("#fab").style.display = selectMode ? "none" : "";
  $("#selectbtn").classList.toggle("on", selectMode);
  if (!selectMode) return;
  const n = selected.size;
  const vis = visibleSlugs();
  const allSel = vis.length && vis.every(s => selected.has(s));
  bar.innerHTML = `
    <div class="bulk-top"><b>${n} ausgewählt</b>
      <button class="btn small ghost" data-bulk="all">${allSel ? "Keine" : "Alle"}</button>
      <button class="btn small ghost" data-bulk="close" aria-label="Auswahl beenden">✕</button></div>
    <div class="bulk-actions">
      <button class="btn small" data-bulk="read" ${n ? "" : "disabled"}>✓ Gelesen</button>
      <button class="btn small" data-bulk="cat" ${n ? "" : "disabled"}>Kategorie …</button>
      <button class="btn small" data-bulk="prio" ${n ? "" : "disabled"}>★ Priorität …</button>
      <button class="btn small danger" data-bulk="remove" ${n ? "" : "disabled"}>Entfernen</button>
    </div>`;
}

$("#bulkbar").addEventListener("click", async e => {
  const b = e.target.closest("[data-bulk]"); if (!b) return;
  const slugs = [...selected];
  const n = slugs.length;
  switch (b.dataset.bulk) {
    case "close": setSelectMode(false); return;
    case "all": {
      const vis = visibleSlugs();
      if (vis.every(s => selected.has(s))) vis.forEach(s => selected.delete(s)); else vis.forEach(s => selected.add(s));
      render(); return;
    }
    case "read":
      await changeMany(slugs, sl => { const v = view(sl); return v.source === "manual" ? {} : { r: Math.max(v.latest_free_total || 0, v.last_read) }; },
        `${n} ${n === 1 ? "Serie" : "Serien"} auf neuesten Stand gesetzt`);
      setSelectMode(false); return;
    case "remove":
      await changeMany(slugs, () => null, `${n} ${n === 1 ? "Serie" : "Serien"} entfernt`);
      setSelectMode(false); return;
    case "cat": case "prio": openBulkSheet(b.dataset.bulk); return;
  }
});

function openBulkSheet(kind) {
  const body = kind === "cat"
    ? CATS.map(c => `<button class="btn" data-bulkset="c" data-v="${c.id}">${c.label}</button>`).join("")
    : PRIOS.map(p => `<button class="btn" data-bulkset="p" data-v="${p.v}"><span class="s">${p.s}</span> ${p.l}</button>`).join("");
  $("#bulksheet-title").textContent = `${selected.size} ausgewählt: ${kind === "cat" ? "Kategorie" : "Priorität"}`;
  $("#bulksheet-body").innerHTML = body;
  openSheet($("#bulksheet"));
}
$("#bulksheet-body").addEventListener("click", async e => {
  const b = e.target.closest("[data-bulkset]"); if (!b) return;
  const field = b.dataset.bulkset, val = field === "p" ? +b.dataset.v : b.dataset.v;
  const slugs = [...selected], n = slugs.length;
  closeSheets();
  const label = field === "c" ? CATS.find(c => c.id === val).label : PRIOS.find(p => p.v === val).l;
  await changeMany(slugs, () => ({ [field]: val }), `${n} ${n === 1 ? "Serie" : "Serien"} → ${label}`);
  setSelectMode(false);
});
$("#selectbtn").onclick = () => setSelectMode(!selectMode);

// Lange drücken (Handy) startet die Auswahl
{
  let timer = null, startX = 0, startY = 0, fired = false;
  main.addEventListener("pointerdown", e => {
    const c = e.target.closest(".card"); if (!c || selectMode || e.button > 0) return;
    if (e.target.closest("input, textarea, .panel")) return;
    fired = false; startX = e.clientX; startY = e.clientY;
    timer = setTimeout(() => { fired = true; navigator.vibrate?.(15); setSelectMode(true, c.dataset.slug); }, 480);
  });
  const cancel = e => {
    if (timer && (e.type !== "pointermove" || Math.hypot(e.clientX - startX, e.clientY - startY) > 10)) { clearTimeout(timer); timer = null; }
  };
  ["pointerup", "pointercancel", "pointermove", "scroll"].forEach(t => main.addEventListener(t, cancel, { passive: true }));
  main.addEventListener("click", e => {
    // nur den Klick verschlucken, der vom langen Drücken selbst stammt (gleiche Stelle)
    if (fired && Math.hypot(e.clientX - startX, e.clientY - startY) < 15) { e.preventDefault(); e.stopImmediatePropagation(); }
    fired = false;
  }, true);
  main.addEventListener("contextmenu", e => { if (e.target.closest(".card") && (fired || timer)) e.preventDefault(); });
}

// ------------------------------------------------------------ Filter
function setFilter(v) {
  filterText = v.trim(); $("#filter").value = v; $("#filterclear").hidden = !v; render();
}
$("#filter").addEventListener("input", e => { filterText = e.target.value.trim(); $("#filterclear").hidden = !filterText; render(); });
$("#filterclear").onclick = () => { setFilter(""); $("#filter").focus(); };

// ------------------------------------------------------------ Tastatur (PC)
document.addEventListener("keydown", e => {
  const typing = e.target.matches("input, textarea, select");
  if (e.key === "Escape") {
    if (document.querySelector(".sheet.show")) { closeSheets(); return; }
    if (typing && e.target.id === "filter") { setFilter(""); e.target.blur(); return; }
    if (selectMode) { setSelectMode(false); return; }
    if (openSlug) { openSlug = null; render(); return; }
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector(".sheet.show")) return;
  const k = e.key.toLowerCase();
  if (k === "/" || k === "f") { e.preventDefault(); $("#filter").focus(); }
  else if (k === "n" || k === "+") { e.preventDefault(); $("#fab").click(); }
  else if (k === "m") setSelectMode(!selectMode);
  else if (k === "a" && selectMode) { visibleSlugs().forEach(s => selected.add(s)); render(); }
  else if (["1", "2", "3", "4"].includes(k)) { tab = CATS[+k - 1].id; lsSet("tab", tab); render(); }
  else if (k === "r") $("#reload").click();
});

// ------------------------------------------------------------ Hinzufügen
let addCat = "reading", addPrio = 2;
function renderAddOpts() {
  $("#addcat").innerHTML = CATS.map(c => `<button data-v="${c.id}" class="${addCat === c.id ? "on" : ""}">${c.short}</button>`).join("");
  $("#addprio").innerHTML = PRIOS.map(p => `<button data-v="${p.v}" class="${addPrio === p.v ? "on" : ""}"><span class="s">${p.s}</span> ${p.l}</button>`).join("");
  $("#addprio-row").style.display = addCat === "reading" || addCat === "planned" ? "" : "none";
  $("#manual").style.display = addCat === "planned" ? "" : "none";
  if ($("#q").value.trim().length >= 2) doSearch($("#q").value.trim());
}
$("#addcat").onclick = e => { const b = e.target.closest("button"); if (b) { addCat = b.dataset.v; renderAddOpts(); } };
$("#addprio").onclick = e => { const b = e.target.closest("button"); if (b) { addPrio = +b.dataset.v; renderAddOpts(); } };

function openSheet(el) { el.classList.add("show"); $("#sheetbg").classList.add("show"); }
function closeSheets() { document.querySelectorAll(".sheet").forEach(s => s.classList.remove("show")); $("#sheetbg").classList.remove("show"); render(); }
document.querySelectorAll("[data-close]").forEach(b => b.onclick = closeSheets);
$("#sheetbg").onclick = closeSheets;
$("#fab").onclick = () => { addCat = tab; renderAddOpts(); openSheet($("#sheet")); setTimeout(() => $("#q").focus(), 250); };

const needsChapter = () => addCat === "reading" || addCat === "dropped";
let searchTimer;
$("#q").addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = $("#q").value.trim();
  if (/^https?:/.test(q)) {
    $("#results").innerHTML = `<div class="result" style="grid-template-columns:1fr"><div>Link erkannt.<div class="row" style="margin-top:6px">
      <button class="btn primary small" id="addlink">Hinzufügen</button></div></div></div>`;
    $("#addlink").onclick = () => doAdd(q, "", $("#addlink"));
    return;
  }
  if (q.length < 2) { $("#results").innerHTML = ""; return; }
  searchTimer = setTimeout(() => doSearch(q), 150);
});

function searchCatalog(q) {
  const want = norm(q); if (!want) return [];
  const words = want.split(" ");
  const scored = [];
  for (const x of CAT.series) {
    let best = 0;
    for (const n of x._norm) {
      if (n === want) best = Math.max(best, 100);
      else if (n.startsWith(want)) best = Math.max(best, 80);
      else if (n.includes(want)) best = Math.max(best, 60);
      else if (words.every(w => n.includes(w))) best = Math.max(best, 40);
    }
    if (best) scored.push([best, x]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].t.localeCompare(b[1].t)).slice(0, 15).map(s => s[1]);
}

function doSearch(q) {
  const res = searchCatalog(q);
  if (!res.length) {
    $("#results").innerHTML = `<div class="hint">Nichts auf Asura gefunden.${addCat === "planned" ? " Unten kannst du den Titel trotzdem merken." : ""}</div>`;
    if (addCat === "planned") { $("#manual").open = true; $("#m-title").value = q; }
    return;
  }
  $("#results").innerHTML = res.map(x => {
    const tracked = ITEMS[x.s];
    return `<div class="result" data-slug="${esc(x.s)}">
      <img src="${esc(x.c || "")}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
      <div><div class="title"><span>${esc(x.t)}</span></div>
        <div class="meta"><span>${fmt(maxNum(x.n) ?? x.cc)} Chapter</span>${x.st ? `<span class="pill ${esc(x.st)}">${esc(statusDe(x.st))}</span>` : ""}</div>
        <div class="row" style="margin-top:6px">${tracked ? `<span class="hint">✓ schon drin (${esc(CATS.find(c => c.id === (tracked.c || "reading"))?.label)})</span>` :
          (needsChapter() ? `<input type="number" step="any" min="0" inputmode="decimal" placeholder="gelesen bis">` : "") +
          `<button class="btn primary small" data-add>Hinzufügen</button>`}</div>
      </div></div>`;
  }).join("") + (needsChapter() ? `<div class="hint">„gelesen bis“ leer lassen = ${addCat === "reading" ? "du bist auf dem neuesten Stand" : "alles gelesen bis zum Abbruch"}.</div>` : "");
}

$("#results").addEventListener("click", e => {
  const b = e.target.closest("[data-add]"); if (!b) return;
  const row = b.closest(".result");
  doAdd(row.dataset.slug, row.querySelector("input")?.value || "", b);
});

function doAdd(input, lastRead, btn) {
  try {
    const lr = lastRead === "" ? null : parseFloat(lastRead);
    const r = addSeries(input, { lastRead: isNaN(lr) ? null : lr, category: addCat, priority: addPrio });
    btn.outerHTML = `<span class="hint">✓ hinzugefügt (${esc(CATS.find(c => c.id === r.category).label)})</span>`;
    toast(`${r.title} hinzugefügt`, () => changeMany([r.slug], () => null, ""));
  } catch (e) { toast(e.message); }
}

$("#m-add").onclick = () => {
  try {
    const r = addManual($("#m-title").value, $("#m-link").value, $("#m-note").value, addPrio);
    toast(r.found ? "Gemerkt – und schon auf Asura gefunden!" : "Auf die Merkliste gesetzt");
    $("#m-title").value = $("#m-link").value = $("#m-note").value = "";
  } catch (e) { toast(e.message); }
};

$("#addmany").onclick = () => {
  const ok = [], failed = [];
  for (const line of $("#many").value.split("\n").map(l => l.trim()).filter(Boolean)) {
    try {
      if (/asurascans\.com/.test(line) || addCat !== "planned") ok.push(addSeries(line, { category: addCat, priority: addPrio }).title);
      else { addManual(line, "", "", addPrio); ok.push(line); }
    } catch (e) { failed.push(`${line} – ${e.message}`); }
  }
  toast(`${ok.length} hinzugefügt` + (failed.length ? `, ${failed.length} fehlgeschlagen` : ""));
  if (failed.length) alert("Nicht geklappt:\n" + failed.join("\n")); else $("#many").value = "";
};

// ------------------------------------------------------------ Einstellungen, Import, Export
function renderSettings() {
  const live = store?.kind === "firebase";
  const fbReady = !!(CFG.firebase && CFG.firebase.apiKey);
  let conn;
  if (live) conn = `<div class="box"><b>✅ Online verbunden</b>
      <div class="hint">Deine Liste wird in der Datenbank gespeichert und ist auf allen Geräten gleich, die diesen Link benutzen.</div>
      <div class="linkbox" id="mylink">${esc(myLink())}</div>
      <div class="row"><button class="btn small" id="copylink">Link kopieren</button></div>
      <div class="hint">Diesen Link auf dem iPhone in Safari öffnen → Teilen → „Zum Home-Bildschirm“. Nicht öffentlich teilen – wer ihn kennt, kann deine Liste ändern.</div></div>`;
  else if (fbReady && !KEY) conn = `<div class="box"><b>Liste anlegen</b>
      <div class="hint">Die Online-Datenbank ist eingerichtet. Lege einmal deine Liste an – du bekommst einen geheimen Link, den du auf allen Geräten öffnest.</div>
      <div><button class="btn primary" id="mkkey">Neue Liste anlegen</button></div>
      <div class="hint">Schon eine Liste? Dann einfach deinen Link öffnen.</div></div>`;
  else conn = `<div class="box"><b>⚠️ Nur auf diesem Gerät</b>
      <div class="hint">${fbReady ? "Die Datenbank ist gerade nicht erreichbar." : "Es ist noch keine Online-Datenbank eingetragen (config.js). Bis dahin bleibt die Liste nur in diesem Browser."}</div></div>`;

  $("#settings-body").innerHTML = conn + `
    <div class="box"><b>Ansicht</b>
      <label class="row"><input type="checkbox" id="compact" ${document.body.classList.contains("compact") ? "checked" : ""}> Kompakte Ansicht (kleinere Karten)</label>
      <label class="row"><input type="checkbox" id="hidecovers" ${document.body.classList.contains("nocovers") ? "checked" : ""}> Cover ausblenden</label>
      <div class="hint"><b>Mehrere ändern:</b> Karte lange gedrückt halten oder ☑ oben antippen. Abschnitts-Überschrift antippen = ganzen Abschnitt auswählen.</div>
      <div class="hint"><b>Tastenkürzel am PC:</b> <code>/</code> Filter · <code>N</code> Hinzufügen · <code>M</code> Mehrfachauswahl · <code>A</code> alle auswählen · <code>1–4</code> Reiter · <code>R</code> neu laden · <code>Esc</code> schließen</div></div>
    <div class="box"><b>Liste aus der alten PC-Version übernehmen</b>
      <div class="hint">Wähle die Datei <code>data.json</code> der PC-Version. Serien, Stände, Kategorien, Prioritäten und Notizen werden übernommen.</div>
      <div class="row"><span class="lbl">Serien mit Stand 0</span>
        <select id="zerocat">${CATS.map(c => `<option value="${c.id}" ${c.id === "unknown" ? "selected" : ""}>${c.label}</option>`).join("")}</select></div>
      <div class="hint">(gilt nur für Serien ohne Kategorie aus der ersten PC-Version)</div>
      <div><button class="btn" id="importbtn">Datei wählen …</button></div></div>
    <div class="box"><b>Sicherung</b>
      <div class="hint">${Object.keys(ITEMS).length} Einträge · Asura-Katalog: ${CAT.count || 0} Serien, Stand ${CAT.updated ? clock(CAT.updated * 1000) : "–"}</div>
      <div><button class="btn small" id="exportbtn">Liste als Datei sichern</button></div></div>`;

  $("#compact").onchange = e => { document.body.classList.toggle("compact", e.target.checked); lsSet("compact", e.target.checked ? "1" : ""); };
  $("#hidecovers").onchange = e => { document.body.classList.toggle("nocovers", e.target.checked); lsSet("nocovers", e.target.checked ? "1" : ""); };
  $("#copylink")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(myLink()); toast("Link kopiert"); } catch { toast("Bitte den Link markieren und kopieren"); }
  });
  $("#mkkey")?.addEventListener("click", () => {
    if (!confirm("Neue Liste anlegen? Deine bisher nur hier gespeicherten Einträge werden mit übernommen.")) return;
    const local = (() => { try { return JSON.parse(lsGet("asura-items") || "{}"); } catch { return {}; } })();
    KEY = newKey(); lsSet("asura-key", KEY); if (Object.keys(local).length) lsSet("asura-migrate", "1");
    location.href = myLink();
  });
  $("#importbtn").onclick = () => $("#importfile").click();
  $("#exportbtn").onclick = () => {
    const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), items: ITEMS }, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `asura-tracker-sicherung-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
}
$("#gear").onclick = () => { renderSettings(); openSheet($("#settings")); };

$("#importfile").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = ""; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const zero = $("#zerocat")?.value || "unknown";
    const out = {};
    if (data.items) Object.assign(out, data.items);              // Sicherung aus der Web-Version
    for (const [slug, e2] of Object.entries(data.series || {})) { // data.json der PC-Version
      if (e2.source === "manual") {
        out[slug] = { m: 1, t: e2.title, l: e2.link || "", n: e2.note || "", c: e2.category || "planned", p: e2.priority || 2, a: Date.now() };
        continue;
      }
      const lr = e2.last_read || 0;
      out[slug] = {
        c: e2.category || (lr > 0 ? "reading" : zero), p: e2.priority || 2, r: lr, n: e2.note || "",
        s: (e2.status && e2.status !== "unknown" ? e2.status : BY_SLUG.get(slug)?.st) || "", a: Date.parse(e2.added_at || "") || Date.now(),
      };
    }
    const n = Object.keys(out).length;
    if (!n) { toast("In der Datei wurden keine Serien gefunden"); return; }
    if (!confirm(`${n} Einträge übernehmen? Gleichnamige Einträge in deiner Liste werden überschrieben.`)) return;
    Object.assign(ITEMS, out); render();
    bg(store.setMany(out));
    toast(`${n} Einträge übernommen ✓`); closeSheets();
  } catch (err) { console.error(err); toast("Datei konnte nicht gelesen werden"); }
});

// ------------------------------------------------------------ Offline-Fähigkeit
window.addEventListener("online", () => { render(); loadCatalog(); });
window.addEventListener("offline", render);
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(e => console.warn("Service Worker", e));
}

// ------------------------------------------------------------ Start
if (lsGet("compact")) document.body.classList.add("compact");
if (lsGet("nocovers")) document.body.classList.add("nocovers");
(async () => {
  store = await makeStore(items => { ITEMS = { ...items }; render(); });
  // Einträge, die vor dem Anlegen der Online-Liste nur lokal waren, einmalig hochladen
  if (store.kind === "firebase" && lsGet("asura-migrate")) {
    try {
      const local = JSON.parse(lsGet("asura-items") || "{}");
      if (Object.keys(local).length) await store.setMany(local);
      lsSet("asura-migrate", "");
    } catch (e) { console.error(e); }
  }
  render();
  await loadCatalog();
  setInterval(loadCatalog, 10 * 60 * 1000);
  setInterval(render, 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) loadCatalog(); });
})();
