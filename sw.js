// Service Worker: exposes /api/parse and /api/dicts, and OWNS the MeCab
// instance directly (a SW is a worker context itself; Chromium forbids
// constructing DedicatedWorkers inside a ServiceWorker). If the SW is
// terminated by the browser, the next request lazily re-initializes from
// Cache Storage (~0.5s dictionary load), which is the recovery path.
//
// Classic script: ServiceWorkerGlobalScope disallows import(), so the ESM
// wrapper is consumed as an IIFE bundle built by build/bundle-sw.sh
// (bun build --format iife --global-name MecabWasm).
importScripts('/dist/mecab-classic.js');     // emscripten glue (MODULARIZE, classic)
importScripts('/dist/mecab-sw-bundle.js');   // wrapper bundle (iife, MecabWasm namespace)
const { createMeCabClassic: createMeCab, validateParseRequest, isTooLong } = self.MecabWasm;
const DICT_CACHE = 'mecab-dicts-v2';   // bump on dictionary version change
const STATIC_CACHE = 'mecab-static-v2';

let mecabKey = null;
let mecabPromise = null;

function broadcastProgress(p) {
  self.clients.matchAll({ type: 'window' })
    .then((all) => all.forEach((c) => c.postMessage({ type: 'progress', payload: p })))
    .catch(() => {});
}

async function getMeCab(dic) {
  if (mecabPromise && mecabKey === dic.manifest) return mecabPromise;
  const prev = mecabPromise;
  mecabKey = dic.manifest;
  mecabPromise = createMeCab({
    manifestUrl: dic.manifest,
    wasmUrl: '/dist/mecab.wasm',
    onProgress: broadcastProgress,
  }).catch((e) => {
    if (mecabKey === dic.manifest) { mecabKey = null; mecabPromise = null; }
    throw e;
  });
  if (prev) prev.then((i) => i.destroy()).catch(() => {});
  return mecabPromise;
}

function resetMeCab() { mecabKey = null; mecabPromise = null; }

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

async function handleParse(request) {
  let body;
  try { body = await request.json(); }
  catch { return json(400, { error: { code: 'bad_request', message: 'expected JSON body' } }); }
  const bad = validateParseRequest(body);
  if (bad) return json(bad.status, { error: { code: bad.code, message: bad.message } });
  const { text, n } = body;
  if (text === '') return json(200, { result: '' });
  if (isTooLong(text)) {
    return json(413, { error: { code: 'input_too_long', message: 'input exceeds 10KB' } });
  }

  const dicts = await (await fetch('/dictionaries/index.json')).json();
  const wanted = body.dic || dicts.dicts[0].name;
  const dic = dicts.dicts.find((d) => d.name === wanted);
  if (!dic) {
    return json(404, { error: { code: 'dict_not_found', message: `unknown dictionary: ${wanted}`,
                                availableDicts: dicts.dicts.map((d) => d.name) } });
  }

  const codes = { input_too_long: 413, dict_not_found: 404, dict_fetch: 502,
                  dict_corrupt: 502, bad_manifest: 502 };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const m = await getMeCab(dic);
      const payload = n
        ? { results: m.parseNBest(text, n) }
        : { result: m.parse(text) };
      return json(200, { ...payload, dic: dic.name });
    } catch (err) {
      if (err.code && codes[err.code] !== undefined) {
        const out = { error: { code: err.code, message: err.message, retryable: !!err.retryable } };
        if (err.availableDicts) out.error.availableDicts = err.availableDicts;
        return json(codes[err.code], out);
      }
      if (err.code === 'destroyed' || !err.code) {
        // wasm abort / lost instance (SW restart): rebuild once, then 503
        resetMeCab();
        if (attempt < 2) continue;
        return json(503, { error: { code: 'worker_unavailable',
                                    message: err.message || 'engine unavailable', retryable: true } });
      }
      return json(500, { error: { code: err.code || 'internal', message: err.message } });
    }
  }
}

async function handleDicts() {
  const resp = await fetch('/dictionaries/index.json');
  return new Response(await resp.text(), { headers: { 'Content-Type': 'application/json' } });
}

async function cacheFirst(request) {
  const cache = await caches.open(request.url.includes('/dictionaries/') ? DICT_CACHE : STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const resp = await fetch(request);
  if (resp.ok) cache.put(request, resp.clone());
  return resp;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname === '/api/parse' && e.request.method === 'POST') {
    e.respondWith(handleParse(e.request).catch((err) =>
      json(500, { error: { code: 'sw_internal', message: String(err && err.message || err),
                           stack: String(err && err.stack || '').slice(0, 300) } })));
  } else if (url.pathname === '/api/dicts') {
    e.respondWith(handleDicts());
  } else if (url.pathname.startsWith('/dictionaries/') || url.pathname.startsWith('/dist/')) {
    e.respondWith(cacheFirst(e.request));
  }
});
