// Kill switch for the old UI's service worker (2026-12-28). Browsers that
// still run it fetch this file on their update check; it clears all caches,
// unregisters itself and reloads open tabs. The app registers no service
// worker. Can be removed once old installs have updated (a few months).
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: "window" });
      clients.forEach((client) => client.navigate(client.url));
    })(),
  );
});
