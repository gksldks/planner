// ???뚯씪??湲곌린????ν빐 ?먯뼱 ?ㅽ봽?쇱씤?먯꽌???대━寃??⑸땲??
// ???뚯씪??怨좎튇 ?ㅼ뿉??VERSION ?レ옄瑜??щ젮 二쇱꽭??
const VERSION = 'v3';
const CACHE = `planner-${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './config.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // ?????뚯씪: ?명꽣?룹씠 ?섎㈃ 理쒖떊 ?뚯씪, ???섎㈃ ??ν빐 ???뚯씪
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  // Firebase ?쇱씠釉뚮윭由??뚯씪: ??踰?諛쏆쑝硫???ν빐 ?먭퀬 ?ъ궗??  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    e.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      }))
    );
  }
});
