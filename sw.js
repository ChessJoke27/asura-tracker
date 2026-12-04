// Service Worker: macht den Asura Tracker offline nutzbar.
// - App-Dateien: sofort aus dem Speicher, im Hintergrund aktualisiert
// - Katalog: erst Netz (max. 5 s), sonst letzter gespeicherter Stand
// - Firebase-Bibliothek und Cover: einmal laden, dann aus dem Speicher
// Die Liste selbst speichert Firebase offline (IndexedDB) und gleicht später ab.
// Alle Speicher heißen „asura-…“, damit sie nicht mit anderen Seiten auf chessjoke27.github.io kollidieren.
const VERSION = "v2";
const APP = `asura-app-${VERSION}`, DATA = "asura-data", LIBS = "asura-libs", COVERS = "asura-covers";
const LEGACY = ["app-v1", "data", "libs", "covers"];
const SHELL = ["./", "index.html", "app.js", "config.js", "manifest.webmanifest",
  "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "data/catalog.json"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys())
      if ((k.startsWith("asura-app-") && k !== APP) || LEGACY.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function staleWhileRevalidate(req, cacheName, key) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(key || req, { ignoreSearch: true });
  const fresh = fetch(req).then(r => { if (r.ok) cache.put(key || req, r.clone()); return r; }).catch(() => null);
  return hit || (await fresh) || new Response("Offline", { status: 503 });
}
async function networkFirst(req, cacheName, timeoutMs) {
  const cache = await caches.open(cacheName);
  try {
    const r = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs))]);
    if (r.ok) { cache.put("data/catalog.json", r.clone()); return r; }
    throw new Error(r.status);
  } catch {
    return (await cache.match("data/catalog.json")) || (await caches.match("data/catalog.json", { ignoreSearch: true }))
      || new Response('{"updated":0,"series":[]}', { headers: { "Content-Type": "application/json" } });
  }
}
async function cacheFirst(req, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const r = await fetch(req);
    if (r.ok || r.type === "opaque") {
      cache.put(req, r.clone());
      if (maxEntries) cache.keys().then(keys => { if (keys.length > maxEntries) cache.delete(keys[0]); });
    }
    return r;
  } catch { return new Response("", { status: 504 }); }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin === scope.origin && url.pathname.startsWith(scope.pathname)) {
    if (url.pathname.endsWith("/data/catalog.json")) return e.respondWith(networkFirst(req, DATA, 5000));
    if (req.mode === "navigate") return e.respondWith(staleWhileRevalidate(req, APP, "index.html"));
    return e.respondWith(staleWhileRevalidate(req, APP));
  }
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) return e.respondWith(cacheFirst(req, LIBS));
  if (url.hostname === "cdn.asurascans.com" && url.pathname.includes("/covers/")) return e.respondWith(cacheFirst(req, COVERS, 600));
});
