import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

test('initial requests reuse verified bytes once and readiness verifies the backing cache', async (t) => {
  const script = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const scope = 'https://example.test/kolesa/';
  const handlers = new Map();
  const map = new Map();
  let hashes = 0;
  let hashTime = 0;
  const context = createContext({
    self: { registration: { scope }, addEventListener: (type, fn) => handlers.set(type, fn) },
    caches: { open: async () => ({
      match: async (url) => map.get(url)?.clone(),
      put: async (url, response) => map.set(url, response),
    }) },
    fetch: async (url) => new Response(await readFile(new URL(url.slice(scope.length), new URL('../', import.meta.url)))),
    crypto: { subtle: { async digest(...args) {
      hashes++;
      const start = performance.now();
      try { return await crypto.subtle.digest(...args); }
      finally { hashTime += performance.now() - start; }
    } } },
    Response, URL,
  });
  runInContext(script, context);
  await new Promise((resolve) => handlers.get('install')({ waitUntil: resolve }));
  const totalAssets = map.size;
  assert.ok(totalAssets > 1);
  hashes = 0;
  hashTime = 0;

  const navigate = (id) => new Promise((resolve) => handlers.get('fetch')({
    request: { url: scope, method: 'GET', mode: 'navigate' }, resultingClientId: id, respondWith: resolve,
  }));
  const fetchAsset = (clientId, url) => new Promise((resolve) => handlers.get('fetch')({
    request: { url, method: 'GET' }, clientId, respondWith: resolve,
  }));
  const start = performance.now();
  assert.equal((await navigate('first')).ok, true);
  for (const url of map.keys()) {
    if (!url.endsWith('index.html')) assert.equal((await fetchAsset('first', url)).ok, true);
  }
  assert.equal(hashes, totalAssets);
  t.diagnostic(`Warm navigation and initial resources: ${hashes} hashes, previously ${2 * totalAssets - 1} (same request sequence); ${(performance.now() - start).toFixed(1)} ms wall time, ${hashTime.toFixed(1)} ms cumulative digest time in Node fixture.`);

  assert.equal((await fetchAsset('other', scope + 'v2.1.0/style.css')).ok, true);
  assert.equal(hashes, totalAssets + 1);
  const css = scope + 'v2.1.0/style.css';
  map.set(css, new Response('corrupt'));
  const result = await new Promise((resolve) => handlers.get('message')({
    data: { type: 'check-cache' }, ports: [{ postMessage: resolve }], waitUntil() {},
  }));
  assert.equal(result.ready, true);
  assert.notEqual(await map.get(css).clone().text(), 'corrupt');
  assert.equal(hashes, 2 * totalAssets + 2);
});
