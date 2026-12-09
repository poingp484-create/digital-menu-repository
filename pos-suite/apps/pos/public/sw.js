/*
 * POS service worker: lets the billing screen open and work without a connection.
 *
 * What is cached, and why:
 *  - /_next/static/* (hashed, immutable build files): cache-first.
 *  - The billing page and the provisional-receipt page: the last copy loaded while
 *    online, served only when the network is unreachable.
 *  - /offline, the manifest and the icon: precached fallbacks.
 * Never cached: API routes, database calls (other origin), and every other page.
 * Sales made offline are NOT stored here; they live in IndexedDB (see lib/offline).
 *
 * Cached pages contain the signed-in user's name and permissions, so they are deleted
 * whenever the login page is loaded (sign-out, expired session or another user).
 */
const VERSION = "v1"; // bump to drop every cached file after a breaking change
const STATIC = `pos-static-${VERSION}`;
const PAGES = `pos-pages-${VERSION}`;
const PRECACHE = ["/offline", "/manifest.webmanifest", "/icon.svg"];
const PROVISIONAL_SHELL = "/print/provisional/__shell";
const NAV_TIMEOUT_MS = 6000;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC);
    await cache.addAll(PRECACHE);
    // The offline page must be able to start on its own: cache the build files it uses.
    const offline = await cache.match("/offline");
    if (offline) await cachePageAssets(await offline.text());
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([STATIC, PAGES]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "clear-pages") event.waitUntil(caches.delete(PAGES));
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

/** Which cached page (if any) stands in for this navigation when offline. */
function offlineKey(path) {
  if (path === "/billing") return "/billing";
  if (path.startsWith("/print/provisional/")) return PROVISIONAL_SHELL;
  return null;
}

async function cacheGoodPage(key, response) {
  // Only a real page for a signed-in user: not a redirect to /login, not an error.
  if (!response.ok || response.redirected || response.type !== "basic") return;
  const html = await response.clone().text();
  const cache = await caches.open(PAGES);
  await cache.put(key, response);
  await cachePageAssets(html);
}

/** Every build file a cached page refers to, so it can start without a connection. */
async function cachePageAssets(html) {
  const urls = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) ?? [])];
  const cache = await caches.open(STATIC);
  await Promise.all(urls.map(async (u) => {
    if (await cache.match(u)) return;
    try {
      const res = await fetch(u);
      if (res.ok) await cache.put(u, res);
    } catch { /* offline: try again on the next online load */ }
  }));
}

async function refreshProvisionalShell() {
  try {
    const res = await fetch(PROVISIONAL_SHELL, { credentials: "same-origin" });
    await cacheGoodPage(PROVISIONAL_SHELL, res);
  } catch { /* offline: keep the old copy */ }
}

async function handleNavigation(event, url) {
  if (url.pathname === "/login") {
    await caches.delete(PAGES);
    return fetch(event.request);
  }
  const key = offlineKey(url.pathname);
  try {
    const response = await Promise.race([fetch(event.request), timeout(NAV_TIMEOUT_MS)]);
    if (key) {
      event.waitUntil(cacheGoodPage(key, response.clone()));
      if (key === "/billing") event.waitUntil(refreshProvisionalShell());
    }
    return response;
  } catch {
    if (key) {
      const cached = await caches.match(key, { cacheName: PAGES });
      if (cached) return cached;
    }
    const offline = await caches.match("/offline", { cacheName: STATIC });
    return offline ?? new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;   // database, auth, storage: never touched
  if (url.pathname.startsWith("/api/")) return;       // always live
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event, url));
    return;
  }
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(caches.match(request, { cacheName: STATIC }).then((hit) => hit ?? fetch(request)));
  }
  // Everything else (including React Server Component fetches) goes to the network.
  // When that fails, Next.js falls back to a full navigation, which is handled above.
});
