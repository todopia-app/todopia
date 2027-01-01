// The site that stood at chillplanner.com until 2027-01-01 kept itself in its visitors' browsers by a service worker of this name.
// A browser that still has it fetches this one in its place: it empties what the old one kept, removes itself and opens the page anew.
// The planner has its own worker (`/app/sw.js`), which a new visitor gets; nobody registers this one.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) await caches.delete(key);
      await self.registration.unregister();
      for (const client of await self.clients.matchAll({ type: "window" })) await client.navigate(client.url).catch(() => undefined);
    })(),
  );
});
