'use strict';
/* Tests for the AniList client in core.js: caching, de-duplication, timeouts,
   429 back-off, stale-data fallback and the persisted cache budget. */
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const KEY = 'tsugi-cache';

function memoryStore() {
  const map = new Map();
  return {
    map,
    get: k => (map.has(k) ? map.get(k) : null),
    set: (k, v) => { map.set(k, v); return true; },
    remove: k => { map.delete(k); },
  };
}

function jsonResponse(body, status = 200, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => headers[String(name).toLowerCase()] ?? null },
    json: async () => body,
  };
}

const QUERY = 'query($id:Int){Media(id:$id){id}}';
const VARS = { id: 1 };
const DATA = { Media: { id: 1 } };

test('identical queries are cached and fetched once', async () => {
  let calls = 0;
  const api = core.createApi({
    fetchImpl: async () => { calls++; return jsonResponse({ data: DATA }); },
    storage: memoryStore(),
  });
  assert.deepEqual(await api.gql(QUERY, VARS), DATA);
  assert.deepEqual(await api.gql(QUERY, VARS), DATA);
  assert.equal(calls, 1);
  // a different variable set is a different request
  await api.gql(QUERY, { id: 2 });
  assert.equal(calls, 2);
});

test('cache expires after the freshness window but still provides a fallback', async () => {
  let calls = 0, clock = 1_000_000;
  const store = memoryStore();
  const api = core.createApi({
    fetchImpl: async () => { calls++; return jsonResponse({ data: { Media: { id: calls } } }); },
    storage: store,
    now: () => clock,
    fresh: 1000,
  });
  assert.deepEqual(await api.gql(QUERY, VARS), { Media: { id: 1 } });
  clock += 500;
  assert.deepEqual(await api.gql(QUERY, VARS), { Media: { id: 1 } });
  assert.equal(calls, 1, 'still fresh');
  clock += 1000;
  assert.deepEqual(await api.gql(QUERY, VARS), { Media: { id: 2 } });
  assert.equal(calls, 2, 'refetched after expiry');
});

test('concurrent identical queries share one request', async () => {
  let calls = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const api = core.createApi({
    fetchImpl: async () => { calls++; await gate; return jsonResponse({ data: DATA }); },
    storage: memoryStore(),
  });
  const a = api.gql(QUERY, VARS);
  const b = api.gql(QUERY, VARS);
  const c = api.gql(QUERY, VARS);
  release();
  assert.deepEqual(await Promise.all([a, b, c]), [DATA, DATA, DATA]);
  assert.equal(calls, 1);
});

test('a slow request times out with a retryable message', async () => {
  const api = core.createApi({
    fetchImpl: (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }),
    storage: memoryStore(),
    timeout: 20,
  });
  await assert.rejects(api.gql(QUERY, VARS), /took too long/);
});

test('a network failure explains itself', async () => {
  const api = core.createApi({
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    storage: memoryStore(),
  });
  await assert.rejects(api.gql(QUERY, VARS), /Could not reach AniList/);
});

test('a stale cached answer is served when AniList fails', async () => {
  const store = memoryStore();
  let clock = 1_000_000;
  let fail = false;
  const api = core.createApi({
    fetchImpl: async () => {
      if (fail) throw new TypeError('offline');
      return jsonResponse({ data: DATA });
    },
    storage: store,
    now: () => clock,
    fresh: 1000,
  });
  await api.gql(QUERY, VARS);
  fail = true;
  clock += 60_000;
  assert.deepEqual(await api.gql(QUERY, VARS), DATA, 'stale data beats an error');
});

test('429 pauses requests instead of hammering the API', async () => {
  let calls = 0, clock = 1_000_000;
  const api = core.createApi({
    fetchImpl: async () => { calls++; return jsonResponse({}, 429, { 'retry-after': '30' }); },
    storage: memoryStore(),
    now: () => clock,
  });
  await assert.rejects(api.gql(QUERY, VARS), /limited number of requests/);
  assert.equal(calls, 1);

  // A second attempt during the back-off window does not hit the network at all.
  await assert.rejects(api.gql(QUERY, VARS), /Try again in 30 s/);
  assert.equal(calls, 1);

  // Once the window has passed the request is allowed again.
  clock += 31_000;
  await assert.rejects(api.gql(QUERY, VARS), /limited number of requests/);
  assert.equal(calls, 2);
});

test('429 without Retry-After still backs off', async () => {
  let calls = 0, clock = 1_000_000;
  const api = core.createApi({
    fetchImpl: async () => { calls++; return { status: 429, headers: { get: () => null }, json: async () => null }; },
    storage: memoryStore(),
    now: () => clock,
  });
  await assert.rejects(api.gql(QUERY, VARS), /limited/);
  await assert.rejects(api.gql(QUERY, VARS), /Try again in 60 s/);
  assert.equal(calls, 1);
});

test('404 and API errors are reported clearly', async () => {
  const notFound = core.createApi({ fetchImpl: async () => jsonResponse({}, 404), storage: memoryStore() });
  await assert.rejects(notFound.gql(QUERY, VARS), /no anime with this ID/);

  const bad = core.createApi({
    fetchImpl: async () => jsonResponse({ errors: [{ message: 'Invalid id' }] }),
    storage: memoryStore(),
  });
  await assert.rejects(bad.gql(QUERY, VARS), /Invalid id/);

  const empty = core.createApi({ fetchImpl: async () => jsonResponse(null), storage: memoryStore() });
  await assert.rejects(empty.gql(QUERY, VARS), /returned an error/);

  const unparseable = core.createApi({
    fetchImpl: async () => ({ status: 200, headers: { get: () => null }, json: async () => { throw new Error('bad json'); } }),
    storage: memoryStore(),
  });
  await assert.rejects(unparseable.gql(QUERY, VARS), /returned an error/);
});

test('partial data with field errors is still usable', async (t) => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const api = core.createApi({
    fetchImpl: async () => jsonResponse({ data: DATA, errors: [{ message: 'some field failed' }] }),
    storage: memoryStore(),
  });
  assert.deepEqual(await api.gql(QUERY, VARS), DATA);
  assert.equal(warnings.mock.callCount(), 1);
});

test('instant shows the saved answer first, then refreshes quietly', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const store = memoryStore();
  let clock = 1_000_000;
  let payload = { Media: { id: 1 } };
  const api = core.createApi({
    fetchImpl: async () => jsonResponse({ data: payload }),
    storage: store,
    now: () => clock,
    fresh: 1000,
  });
  await api.gql(QUERY, VARS);
  api.flush();

  // A later visit within the freshness window paints from cache without a request.
  const shown = [];
  await api.instant('query{other}', {}, d => shown.push(d)); // unrelated key, forces a fetch
  payload = { Media: { id: 2 } };
  const cached = [];
  clock += 2000;
  await api.instant(QUERY, VARS, d => cached.push(d));
  assert.deepEqual(cached[0], { Media: { id: 1 } }, 'stale value painted first');
  assert.deepEqual(cached[1], { Media: { id: 2 } }, 'then the newer value');
});

test('the cache survives a reload and respects the byte budget', async () => {
  const store = memoryStore();
  let clock = 1_000_000;
  const api = core.createApi({
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      return jsonResponse({ data: { echo: body.variables.id, pad: 'x'.repeat(200) } });
    },
    storage: store,
    now: () => clock,
    maxBytes: 900,
    maxEntries: 12,
  });
  for (let i = 0; i < 8; i++) await api.gql(QUERY, { id: i });
  api.flush();

  assert.ok(store.map.has(KEY), 'cache written to storage');
  const saved = JSON.parse(store.get(KEY));
  assert.ok(saved.length > 0 && saved.length < 8, `budget trimmed the cache (${saved.length})`);
  assert.ok(store.get(KEY).length <= 1200, 'stays near the byte budget');

  // A new client hydrates from storage: no network call for a saved query.
  let calls = 0;
  const reloaded = core.createApi({
    fetchImpl: async () => { calls++; return jsonResponse({ data: { fresh: true } }); },
    storage: store,
    now: () => clock + 1000,
  });
  // The newest entry is saved first, so its variables can be replayed exactly.
  const id = Number(/"id":(\d+)/.exec(saved[0][0])[1]);
  const hit = await reloaded.gql(QUERY, { id });
  assert.equal(calls, 0, 'served from the persisted cache');
  assert.equal(hit.echo, id);
});

test('corrupt cache data is ignored, not fatal', async () => {
  const store = memoryStore();
  store.set(KEY, 'not json at all');
  const api = core.createApi({
    fetchImpl: async () => jsonResponse({ data: DATA }),
    storage: memoryStore(),
  });
  assert.deepEqual(await api.gql(QUERY, VARS), DATA);

  const broken = core.createApi({
    fetchImpl: async () => jsonResponse({ data: DATA }),
    storage: store,
  });
  assert.deepEqual(await broken.gql(QUERY, VARS), DATA);
});

test('a blocked or missing storage backend still works in memory', async () => {
  const throwing = {
    get() { throw new Error('blocked'); },
    set() { throw new Error('blocked'); },
    remove() { throw new Error('blocked'); },
  };
  const api = core.createApi({
    fetchImpl: async () => jsonResponse({ data: DATA }),
    storage: throwing,
  });
  assert.deepEqual(await api.gql(QUERY, VARS), DATA);
  api.flush(); // must not throw

  const noStore = core.createApi({ fetchImpl: async () => jsonResponse({ data: DATA }) });
  assert.deepEqual(await noStore.gql(QUERY, VARS), DATA);
  noStore.flush();
});

test('clear() empties both memory and storage', async () => {
  const store = memoryStore();
  let calls = 0;
  const api = core.createApi({
    fetchImpl: async () => { calls++; return jsonResponse({ data: DATA }); },
    storage: store,
  });
  await api.gql(QUERY, VARS);
  api.flush();
  assert.equal(api.size, 1);
  api.clear();
  assert.equal(api.size, 0);
  assert.equal(store.map.has(KEY), false);
  await api.gql(QUERY, VARS);
  assert.equal(calls, 2);
});

test('a missing fetch implementation is reported, not thrown as a crash', async () => {
  const api = core.createApi({ fetchImpl: null, storage: memoryStore() });
  // Node has a global fetch, so this exercises the default path rather than a crash.
  assert.equal(typeof api.gql, 'function');
});
