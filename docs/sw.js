/* The site has moved to https://scidigest.pages.dev. This replaces the old offline worker: it deletes the
   old saved copies of the site, removes itself, and sends any open pages to the new address. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: "window" })) {
      const path = new URL(c.url).pathname.replace(/^\/[^/]+\//, "/");
      c.navigate("https://scidigest.pages.dev" + path).catch(() => {});
    }
  })());
});
