const CACHE_PREFIX = "habit-tracker-";
const CACHE_NAME = CACHE_PREFIX + "v37";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./inter-latin-wght-normal.woff2",
  "./style.css?v=37",
  "./script.js?v=36",
  "./mood.js?v=36",
  "./github-sync.js?v=22",
  "./icon-192.png",
  "./icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((path) =>
        new Request(new URL(path, self.registration.scope), { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === "navigate") {
    const home = new URL(self.registration.scope);
    const index = new URL("./index.html", home);
    if (url.pathname !== home.pathname && url.pathname !== index.pathname) return;

    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(event.request, { cache: "reload" });
        if (response.ok) await cache.put(index, response.clone());
        return response;
      } catch {
        return (await cache.match(index)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(event.request)) || fetch(event.request);
  })());
});
