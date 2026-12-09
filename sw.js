const RELEASE = '2.1.0';
const PREVIOUS = '2.0.0';
const scope = self.registration.scope;
const prefix = `beqwhite:kolesa:${scope}:shell:`;
const cacheName = prefix + RELEASE;
const previousCache = prefix + PREVIOUS;
const url = (path) => new URL(path, scope).href;
const shell = url('index.html');
/* Release integrity (generated) */
const DIGESTS = {
  "index.html": "629e7163e63a3c8aafcc6160cf525bdcc29f4230117735c0e0bbfb6cf3738cd9",
  "manifest.json": "2fcc701c6126c78961c683e741c66a9623a4b3f2405925e3e603b47717976314",
  "icons/apple-touch-icon.png": "3d2da5910cce35fb76013e9d2ced3596c84351d5a4130a9676b5ee6209e91010",
  "icons/icon-192.png": "5641e4d1f8f3dad63a5f585cd83f0e722b4a6e24f2daaccc044ead7486d04470",
  "icons/icon-512.png": "14546eb03b301634e28faf9ef3716e27d98713a9628c85cd0e294c560be8331d",
  "icons/icon-maskable-512.png": "18a0f6369316c9d1ee6ff1743f4f0565e36b3f89213586808a2c3bd7edbc9874",
  "v2.1.0/app.js": "8f2e49f563710e462a12844dcbcf1b04b173cd2da1693cbf4f0aca801211e8c9",
  "v2.1.0/appearance.js": "930cf33bf09af6a7121c2748b01c51309757a62894509385f2bc9a87ba38a345",
  "v2.1.0/backups.js": "d808202a5dafe74d1e4428940f3c61aa3b6643561ba52965515c9b0419650b83",
  "v2.1.0/calendar.js": "75eee3b4c4894bc6a14eaaae5f0039f30f9d37b19e1b78c22d4887da8005a18f",
  "v2.1.0/cycle.js": "46a6f8353b5cbb3bfeb2244389155a1e007b0201cee71dbfd10a7546580563ac",
  "v2.1.0/dates.js": "cf77441559c79c6b681d5cf470993d91806d24ae85e9bbee8bd90c70c8c3ceb5",
  "v2.1.0/dialogs.js": "791a968a36a2488596435002967d2c25ef55c3007ca2da09ff8dcab1e74da4c3",
  "v2.1.0/offline.js": "ed4dd136ac25111334be9187ef589b4f9a292897a2255b89420c22a0ba5dfa5a",
  "v2.1.0/storage.js": "51634e2a600fd69b96990e843dded54256df7331ef9ddfcfd118b7d091103124",
  "v2.1.0/style.css": "ef8e4694d2e436882d88ed506dc6d7e0bf5adb2575b32925d9a8d74c40413dbe",
  "v2.1.0/swipe.js": "7658b8b9c76bcd742ad6014ea89d519383a8f53f49f376f8e0ad35476922fa9d",
  "v2.1.0/write-queue.js": "bdfa85c803133b3e45de9afa55805eed27aea78131a2759381138abe5813672b"
};
/* End release integrity */
const assets = new Map(Object.entries(DIGESTS).map(([path, digest]) => [url(path), digest]));
const inFlight = new Map();
const navigationAssets = new Map();

function rememberNavigation(clientId, responses) {
  if (!clientId) return;
  // Share the exact verified responses with this page's initial resource requests.
  // Never reuse them for readiness probes, later navigations, or other clients.
  navigationAssets.delete(clientId);
  if (navigationAssets.size >= 4) navigationAssets.delete(navigationAssets.keys().next().value);
  navigationAssets.set(clientId, { responses, expires: Date.now() + 10_000 });
}

function takeNavigationAsset(clientId, href) {
  const bundle = navigationAssets.get(clientId);
  if (!bundle) return null;
  if (Date.now() >= bundle.expires) {
    navigationAssets.delete(clientId);
    return null;
  }
  const response = bundle.responses.get(href);
  bundle.responses.delete(href);
  if (!bundle.responses.size) navigationAssets.delete(clientId);
  return response;
}

async function valid(response, href) {
  if (!response?.ok || response.redirected) return false;
  try {
    const bytes = await response.clone().arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return hex === assets.get(href);
  } catch {
    return false;
  }
}

async function repair(cache, href) {
  const cached = await cache.match(href);
  if (await valid(cached, href)) return cached;
  const response = await fetch(href, { cache: 'reload', redirect: 'error' });
  if (!await valid(response, href)) throw new Error('Release resource failed verification');
  await cache.put(href, response.clone());
  return response;
}

function asset(cache, href) {
  if (!inFlight.has(href)) {
    const task = repair(cache, href).finally(() => inFlight.delete(href));
    inFlight.set(href, task);
  }
  return inFlight.get(href).then((response) => response.clone());
}

async function prepare(cache) {
  // Wait for all writes before reporting readiness or discarding a failed install.
  const paths = [...assets.keys()];
  const results = await Promise.allSettled(paths.map((href) => asset(cache, href)));
  if (results.some(({ status }) => status !== 'fulfilled')) throw new Error('Release is incomplete');
  return new Map(paths.map((href, index) => [href, results[index].value]));
}

function unavailable() {
  return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark"><title>Курс приёма</title>
  <body style="font:1rem system-ui;max-width:28rem;margin:3rem auto;padding:1rem">
  <h1>Офлайн-копия неполная</h1><p>Подключитесь к интернету и попробуйте снова.
  Расписание и отметки остаются в хранилище браузера.</p><a href="${scope}">Повторить загрузку</a></body></html>`, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      await prepare(await caches.open(cacheName));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) &&
        name !== cacheName && name !== previousCache)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const port = event.ports[0];
  if (!port) return;
  event.waitUntil((async () => {
    try {
      if (event.data?.type === 'check-cache') {
        await prepare(await caches.open(cacheName));
        port.postMessage({ ready: true });
      } else if (event.data?.type === 'apply-update') {
        await prepare(await caches.open(cacheName));
        const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
          .filter((client) => client.url.startsWith(scope));
        if (windows.length !== 1 || windows[0].id !== event.source?.id) {
          port.postMessage({ multiple: true });
          return;
        }
        port.postMessage({ applying: true });
        await self.skipWaiting();
      }
    } catch {
      port.postMessage({ ready: false });
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const target = new URL(request.url);
  target.search = '';
  const isShell = request.mode === 'navigate' && (target.href === scope || target.href === shell);
  if (isShell) {
    event.respondWith((async () => {
      try {
        const bundle = await prepare(await caches.open(cacheName));
        const response = bundle.get(shell);
        bundle.delete(shell);
        rememberNavigation(event.resultingClientId, bundle);
        return response;
      } catch {
        return unavailable();
      }
    })());
  } else if (assets.has(request.url)) {
    event.respondWith((async () => {
      try {
        return takeNavigationAsset(event.clientId, request.url) ||
          await asset(await caches.open(cacheName), request.url);
      } catch {
        return Response.error();
      }
    })());
  } else if (request.url.startsWith(url(`v${PREVIOUS}/`))) {
    // Already open pages can finish with the previous immutable bundle.
    event.respondWith((async () => (await caches.match(request, { cacheName: previousCache }))
      || fetch(request))());
  }
});
