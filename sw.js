const CACHE = 'ktantan-v2-6';
const ASSETS = ['index.html', 'cloud.js', 'config.js', 'supabase.js', 'manifest.webmanifest', 'ktantan-logo-32.png', 'ktantan-logo-192.png', 'ktantan-logo-512.png', 'dinosaur-wide.jpg', 'dinosaur-portrait.jpg']
  .map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('ktantan-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin) return;
  if (url.href === new URL('config.js', scope).href) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request, {cache: 'no-store'});
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) ?? new Response('window.KTANTAN_OFFLINE = true;', {
          headers: {'Content-Type': 'application/javascript'},
        });
      }
    })());
    return;
  }
  const navigation = request.mode === 'navigate' &&
    [scope.pathname, new URL('index.html', scope).pathname].includes(url.pathname);
  if (!navigation && !ASSETS.includes(url.href)) return;
  event.respondWith(fetch(request, {cache: 'no-cache'}).catch(() =>
    caches.open(CACHE).then(cache => cache.match(navigation ? ASSETS[0] : url.href))));
});
