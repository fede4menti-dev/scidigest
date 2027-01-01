/* Offline support: pages and data are fetched fresh when online and fall back to the last
   copy when offline. Version bumps clear old caches. */
const CACHE = "scidigest-v28";
const CORE = ["./", "index.html", "search.html", "saved.html", "idea.html", "privacy.html", "terms.html", "cookies.html", "credits.html", "club.html", "data.html", "app.js", "cite.js",
              "manifest.webmanifest", "apple-touch-icon.png", "icon-192.png", "data/index.json", "data/search.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // APIs and images: straight to network
  if (url.pathname.startsWith("/api/")) return;                          // the site's own API: never cached here
  e.respondWith(
    // Always check with the server (cheap if nothing changed), so a new edition shows up right away.
    fetch(req, { cache: "no-cache" }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => fromCache(req, url).then((hit) => hit ? clean(hit) : (req.mode === "navigate" ? offlinePage(url) : Response.error())))
  );
});

// A page that was never opened while online: say so plainly instead of silently showing another page.
function offlinePage(url) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline · SciDigest</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:560px;margin:0 auto;padding:48px 20px;color:#0f1419;background:#edf1f5}
@media (prefers-color-scheme:dark){body{color:#eef1f4;background:#080a0d}a{color:#5eead4}}a{color:#0b6e65;font-weight:600}h1{font-size:1.6rem;margin:0 0 8px}</style></head>
<body><h1>You're offline</h1><p>This page hasn't been saved on this device yet, so it can't open without a connection.
Pages you've opened before still work offline.</p><p><a href="${new URL("index.html", self.registration.scope).href}">Go to the home page</a> ·
<a href="${new URL("saved.html", self.registration.scope).href}">Your saved papers</a></p>
<p><button onclick="location.reload()">Try again</button></p></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// Cloudflare Pages serves "idea.html" as "/idea" through a redirect. A page answered from the cache must
// not be marked as redirected, or the browser refuses it for a navigation, so copy it into a plain response.
function clean(res) {
  if (!res.redirected) return res;
  return res.blob().then((body) => new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }));
}

// A page may be cached as "/reports/x.html" or, on Cloudflare Pages, as "/reports/x": try both.
function fromCache(req, url) {
  return caches.match(req, { ignoreSearch: true }).then((hit) => {
    if (hit) return hit;
    const p = url.pathname;
    const alt = p.endsWith(".html") ? p.slice(0, -5).replace(/\/index$/, "/") : (p.endsWith("/") ? p + "index.html" : p + ".html");
    return caches.match(new URL(alt, url.origin).href, { ignoreSearch: true });
  });
}
