// Service Worker: exposes /api/parse and /api/dicts; owns nothing heavy —
// the MeCab instance lives in sw/parse-worker.js. Crash -> respawn once.
import { validateParseRequest, isTooLong } from './api.js';

const DICT_CACHE = 'mecab-dicts-v2';   // bump on dictionary version change
const STATIC_CACHE = 'mecab-static-v2';

let worker = null;
let reqSeq = 0;
const pending = new Map();

function spawnWorker() {
  worker = new Worker('./parse-worker.js', { type: 'module', name: 'mecab-parse-worker' });
  worker.addEventListener('message', (e) => {
    const { type, id } = e.data;
    if (type === 'progress') return; // progress is streamed to the page below
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (type === 'ok') entry.resolve(e.data.payload);
    else entry.reject(Object.assign(new Error(e.data.error.message), e.data.error));
  });
  worker.addEventListener('error', (ev) => {
    for (const [, entry] of pending) {
      entry.reject(Object.assign(new Error('worker crashed'), { code: 'worker_crash', retryable: true }));
    }
    pending.clear();
    worker = null;
  });
}

function ask(payload, onProgress) {
  return new Promise((resolve, reject) => {
    if (!worker) spawnWorker();
    const id = ++reqSeq;
    const progHandler = (e) => {
      if (e.data.type === 'progress' && onProgress) onProgress(e.data.payload);
    };
    worker.addEventListener('message', progHandler);
    const wrap = (fn) => (v) => {
      if (worker) worker.removeEventListener('message', progHandler);
      fn(v);
    };
    pending.set(id, { resolve: wrap(resolve), reject: wrap(reject) });
    worker.postMessage({ id, ...payload });
  });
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

  let attempt = 0;
  const onProgress = (p) => broadcastProgress(p);
  for (;;) {
    attempt++;
    try {
      const payload = await ask({ type: 'parse', payload: { text, n, manifestUrl: dic.manifest } }, onProgress);
      return json(200, { ...payload, dic: dic.name });
    } catch (err) {
      if (err.code === 'worker_crash' && attempt < 2) continue; // respawn once
      const status = { input_too_long: 413, dict_not_found: 404, dict_fetch: 502,
                       dict_corrupt: 502, bad_manifest: 502 }[err.code] || 500;
      const out = { error: { code: err.code || 'internal', message: err.message,
                             retryable: !!err.retryable } };
      if (err.availableDicts) out.error.availableDicts = err.availableDicts;
      return json(status, out);
    }
  }
}

function broadcastProgress(p) {
  self.registration.active && self.registration.active.then((clients) => {
    clients.matchAll().then((all) => all.forEach((c) => c.postMessage({ type: 'progress', payload: p })));
  });
}

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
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
    e.respondWith(handleParse(e.request));
  } else if (url.pathname === '/api/dicts') {
    e.respondWith(handleDicts());
  } else if (url.pathname.startsWith('/dictionaries/') || url.pathname.startsWith('/dist/')) {
    e.respondWith(cacheFirst(e.request));
  }
});
