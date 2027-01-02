const CACHE_PREFIX = "habit-tracker-";
const CACHE_NAME = CACHE_PREFIX + "v52";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./inter-latin-wght-normal.woff2",
  "./style.css?v=50",
  "./script.js?v=46",
  "./reminders.js?v=52",
  "./board.mjs?v=52",
  "./deadline-model.mjs?v=52",
  "./mood.js?v=36",
  "./github-sync.js?v=43",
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

self.addEventListener('push', event => {
  const { title, body, tag, target } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, icon: './icon-192.png', data: { target }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = event.notification.data.target;
    const home = new URL(self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(item => {
      const url = new URL(item.url);
      return url.origin === home.origin && [home.pathname, home.pathname + 'index.html'].includes(url.pathname);
    });
    if (client) {
      await client.focus();
      client.postMessage({ reminder: target });
    } else {
      home.hash = 'reminder=' + encodeURIComponent(target);
      await self.clients.openWindow(home.href);
    }
  })());
});
