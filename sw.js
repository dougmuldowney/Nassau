// Keeps a copy of the app on the phone so it opens with no signal. Network
// first, so a deploy shows up on the next load; the copy is used only when the
// network fails or takes longer than a few seconds, as it does on a course.
const CACHE = 'nassau-app-v1';
const WAIT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.add('/')).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);

  if(req.mode === 'navigate' && url.origin === location.origin){
    const fresh = fetch(req).then(async res => {
      if(res.ok) await (await caches.open(CACHE)).put('/', res.clone());
      return res;
    });
    e.waitUntil(fresh.catch(() => {}));
    e.respondWith((async () => {
      const slow = new Promise(done => setTimeout(done, WAIT_MS));
      const res = await Promise.race([fresh, slow]).catch(() => null);
      return res || (await caches.match('/')) || fresh;
    })());
    return;
  }

  // Fonts never change at a given URL, so the saved copy is always right.
  // Everything else, the course list included, goes straight to the network.
  if(url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com'){
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if(hit) return hit;
      const res = await fetch(req);
      if(res.ok || res.type === 'opaque') await (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
  }
});
