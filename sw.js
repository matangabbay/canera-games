// Service worker: always fetch the newest version of the game from the
// network, and fall back to the saved copy only when offline. This keeps the
// home-screen app up to date after every change.

const CACHE = "camera-games";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  // One saved copy per file, whatever "?..." was added to the address.
  const key = req.url.split("?")[0];

  e.respondWith(
    (async () => {
      try {
        const res = await fetch(new Request(req.url, { cache: "no-store", credentials: "same-origin" }));
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      } catch (err) {
        const saved = await caches.match(key);
        if (saved) return saved;
        throw err;
      }
    })(),
  );
});
