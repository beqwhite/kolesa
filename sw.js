const RELEASE = '2.0.0';
const scope = self.registration.scope;
const prefix = `beqwhite:kolesa:${scope}:shell:`;
const cacheName = prefix + RELEASE;
const url = (path) => new URL(path, scope).href;
const shell = url('index.html');
const resources = [
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  ...['style.css', 'app.js', 'dates.js', 'cycle.js', 'calendar.js', 'storage.js']
    .map((name) => `v${RELEASE}/${name}`),
].map(url);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch(shell, { cache: 'reload' });
    if (!response.ok || !(await response.clone().text()).includes(`data-release="${RELEASE}"`)) {
      throw new Error('Shell release is unavailable');
    }
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll(resources.map((asset) => new Request(asset, { cache: 'reload' })));
      await cache.put(shell, response);
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const target = new URL(request.url);
  target.search = '';
  const isShell = request.mode === 'navigate' && (target.href === scope || target.href === shell);
  if (!isShell && !resources.includes(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(isShell ? shell : request.url)) || Response.error();
  })());
});
