/* Rozmova service worker.
   HTML is network-first so a new version can never be pinned by a stale cache,
   but if the network is slow (4s) the cached copy opens instead, so the app never hangs
   on a weak connection. Static assets stay cache-first for speed. Google Fonts are kept
   after the first visit so the design survives offline. */
const CACHE = 'rozmova-v60';
const FONT_CACHE = 'rozmova-fonts';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon-192-v14.png', './icon-512-v14.png', './icon-maskable-512-v14.png'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== FONT_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Let the page ask for an immediate update.
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

// v60: cross-origin isolation (COOP + COEP credentialless) so the on-phone speech model can use several CPU cores.
function isolate(res){
  if (!res || res.type !== 'basic' || res.status !== 200) return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
function networkFirst(req){
  return new Promise(resolve => {
    let settled = false;
    const cached = () => caches.match(req).then(hit => hit || caches.match('./index.html')).then(isolate);
    const done = res => { if (!settled && res){ settled = true; resolve(res); } };
    // Slow network: fall back to the saved copy, but keep fetching so the next launch is current.
    const timer = setTimeout(() => { cached().then(done); }, 4000);
    fetch(req).then(res => {
      clearTimeout(timer);
      res = isolate(res);
      if (res && res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      done(res);
    }).catch(() => {
      clearTimeout(timer);
      cached().then(hit => done(hit || Response.error()));
    });
  });
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  if (FONT_HOSTS.indexOf(url.hostname) >= 0){
    e.respondWith(
      caches.open(FONT_CACHE).then(c => c.match(e.request).then(hit => {
        const net = fetch(e.request).then(res => {
          if (res && (res.ok || res.type === 'opaque')) c.put(e.request, res.clone());
          return res;
        }).catch(() => hit);
        return hit || net;
      }))
    );
    return;
  }

  if (url.origin !== location.origin) return;   // never touch the API or audio

  const isPage = e.request.mode === 'navigate' ||
                 (e.request.destination === 'document') ||
                 url.pathname.endsWith('/') ||
                 url.pathname.endsWith('.html');

  if (isPage){
    e.respondWith(networkFirst(e.request));
    return;
  }

  // Static assets: cache first, refresh in the background.
  e.respondWith(
    caches.match(e.request).then(hit =>
      hit ||
      fetch(e.request).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      }).catch(() => hit)
    )
  );
});
