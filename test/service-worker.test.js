import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../public/service-worker.js', import.meta.url), 'utf8');
const ORIGIN = 'https://example.github.io';

function makeResponse(body, { status = 200, type = 'basic' } = {}) {
  return { body, status, type, clone() { return makeResponse(body, { status, type }); } };
}

function setup({ cacheEntries = {}, fetchImpl } = {}) {
  const listeners = {};
  const store = new Map(Object.entries(cacheEntries));
  const calls = { fetch: 0, put: [] };
  const norm = (r) => (typeof r === 'string' ? r : r.url);
  const cache = {
    put: async (req, res) => { calls.put.push(norm(req)); store.set(norm(req), res); },
    addAll: async () => {},
  };
  const caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
    match: async (req, opts) => {
      let k = norm(req);
      if (k.startsWith('./')) k = `${ORIGIN}/GlareGuard/${k.slice(2)}`;
      if (store.has(k)) return store.get(k);
      if (opts && opts.ignoreSearch) {
        const base = k.split('?')[0];
        for (const [key, v] of store) if (key.split('?')[0] === base) return v;
      }
      return undefined;
    },
  };
  const sandbox = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (t, fn) => { listeners[t] = fn; },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches,
    URL,
    fetch: (...a) => { calls.fetch++; return fetchImpl(...a); },
    Promise,
  };
  vm.createContext(sandbox);
  const script = new vm.Script(SRC + '\n;globalThis.__c = { CACHE_NAME, PRECACHE_URLS };');
  script.runInContext(sandbox);

  function dispatch(request) {
    const evt = {
      request,
      responded: undefined,
      waits: [],
      respondWith(p) { this.responded = p; },
      waitUntil(p) { this.waits.push(p); },
    };
    listeners.fetch(evt);
    return evt;
  }
  return { sandbox, dispatch, calls, store, consts: sandbox.__c };
}

const req = (url, extra = {}) => ({ url, method: 'GET', mode: 'cors', ...extra });

test('constants: relative precache, bumped cache name', () => {
  const { consts } = setup({ fetchImpl: async () => makeResponse('x') });
  assert.deepEqual([...consts.PRECACHE_URLS], ['./', './index.html']);
  assert.notEqual(consts.CACHE_NAME, 'glareguard-v1');
  assert.ok(!/EXTERNAL_DOMAINS|isExternal/.test(SRC));
});

test('cross-origin GET is not intercepted', () => {
  const { dispatch } = setup({ fetchImpl: async () => makeResponse('x') });
  for (const u of ['https://www.youtube.com/iframe_api', 'https://example.com/?q=youtube.com']) {
    assert.equal(dispatch(req(u)).responded, undefined, u);
  }
});

test('same-origin URL containing youtube.com in path/query is handled', () => {
  const { dispatch } = setup({ fetchImpl: async () => makeResponse('x') });
  assert.notEqual(dispatch(req(`${ORIGIN}/GlareGuard/?q=youtube.com`)).responded, undefined);
  assert.notEqual(dispatch(req(`${ORIGIN}/youtube.com/x`)).responded, undefined);
});

test('non-GET is not intercepted', () => {
  const { dispatch } = setup({ fetchImpl: async () => makeResponse('x') });
  assert.equal(dispatch(req(`${ORIGIN}/GlareGuard/`, { method: 'POST' })).responded, undefined);
});

test('navigation is network-first and updates cache', async () => {
  const url = `${ORIGIN}/GlareGuard/index.html`;
  const old = makeResponse('old');
  const { dispatch, store } = setup({
    cacheEntries: { [url]: old },
    fetchImpl: async () => makeResponse('new'),
  });
  const evt = dispatch(req(url, { mode: 'navigate' }));
  const res = await evt.responded;
  assert.equal(res.body, 'new');
  await Promise.all(evt.waits);
  await new Promise((r) => setImmediate(r));
  assert.equal(store.get(url).body, 'new');
});

test('non-200 network response is returned and not cached', async () => {
  const url = `${ORIGIN}/GlareGuard/missing.json`;
  const { dispatch, store } = setup({ fetchImpl: async () => makeResponse('nf', { status: 404 }) });
  const evt = dispatch(req(url));
  const res = await evt.responded;
  assert.equal(res.status, 404);
  await Promise.all(evt.waits);
  assert.equal(store.has(url), false);
});

test('offline navigation with ?v= falls back to cached index.html', async () => {
  const cached = makeResponse('shell');
  const { dispatch } = setup({
    cacheEntries: { [`${ORIGIN}/GlareGuard/index.html`]: cached },
    fetchImpl: async () => { throw new TypeError('offline'); },
  });
  const evt = dispatch(req(`${ORIGIN}/GlareGuard/?v=dQw4w9WgXcQ&intensity=30`, { mode: 'navigate' }));
  const res = await evt.responded;
  assert.equal(res.body, 'shell');
});

test('offline with no cache re-throws network error', async () => {
  const { dispatch } = setup({ fetchImpl: async () => { throw new TypeError('offline'); } });
  const evt = dispatch(req(`${ORIGIN}/GlareGuard/manifest.json`));
  await assert.rejects(evt.responded, /offline/);
});

test('cached /assets/ request is served without fetch', async () => {
  const url = `${ORIGIN}/GlareGuard/assets/index-abc.js`;
  const { dispatch, calls } = setup({
    cacheEntries: { [url]: makeResponse('cached-asset') },
    fetchImpl: async () => makeResponse('net'),
  });
  const res = await dispatch(req(url)).responded;
  assert.equal(res.body, 'cached-asset');
  assert.equal(calls.fetch, 0);
});

test('uncached /assets/ request is fetched and cached', async () => {
  const url = `${ORIGIN}/GlareGuard/assets/index-abc.js`;
  const { dispatch, calls, store } = setup({ fetchImpl: async () => makeResponse('net') });
  const evt = dispatch(req(url));
  const res = await evt.responded;
  assert.equal(res.body, 'net');
  assert.equal(calls.fetch, 1);
  await Promise.all(evt.waits);
  await new Promise((r) => setImmediate(r));
  assert.ok(store.has(url));
});
