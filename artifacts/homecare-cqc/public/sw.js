/* KLO93 Unique Homecare installable app service worker.
   Deliberately does NOT cache anything: care, staff and audit data must always be live.
   API calls (/api/*) and every other request go straight to the network.
   Build: import-replit-spa-fallback-2026-12-27 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Remove any caches left by older versions, if any ever existed.
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("klo93-")).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/api/")) return; // never intercept API responses
  // Network passthrough for everything else (no caching of sensitive pages).
});
