// Near-E2E: sw/parse-worker.js loaded under node:worker_threads against a
// real local HTTP server (same URL layout as the demo). Covers:
// init via first parse, FIFO parses, progress events, dict 404 error contract.
import { Worker } from 'node:worker_threads';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.slice(1)));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    res.writeHead(404); res.end('nope'); return;
  }
  res.writeHead(200, { 'Content-Type': p.endsWith('.json') ? 'application/json' : 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

import { pathToFileURL } from 'node:url';
const w = new Worker(`
  const { parentPort, workerData } = require('node:worker_threads');
  globalThis.self = { postMessage: (m) => parentPort.postMessage(m), onmessage: null };
  import(workerData).then(() => {
    parentPort.on('message', (m) => self.onmessage({ data: m }));
  });
`, { eval: true, name: 'worker-under-test',
     workerData: pathToFileURL(path.join(root, 'sw/parse-worker.js')).href });

let seq = 0;
const responses = new Map();
const progressEvents = [];
w.on('message', (m) => {
  if (m.type === 'progress') { progressEvents.push(m.payload); return; }
  responses.get(m.id)?.(m);
});
const ask = (type, payload) => new Promise((resolve, reject) => {
  const id = ++seq;
  responses.set(id, (m) => { responses.delete(id); resolve(m); });
  w.postMessage({ id, type, payload });
  setTimeout(() => responses.has(id) && reject(new Error('timeout')), 120000);
});

const manifestUrl = `${base}/dictionaries/unidic-lite/manifest.json`;

let m = await ask('parse', { text: 'すもももももももものうち', manifestUrl });
assert.equal(m.type, 'ok');
assert(m.payload.result.includes('スモモ'), 'parse result');
assert(progressEvents.length >= 9, `progress events: ${progressEvents.length}`);

m = await ask('parse', { text: '東京で新しいアプリを作る', manifestUrl });
assert.equal(m.type, 'ok');
assert(m.payload.result.includes('トーキョー'));

m = await ask('parse', { text: 'x', n: 3, manifestUrl });
assert.equal(m.type, 'ok');
assert(Array.isArray(m.payload.results) && m.payload.results.length >= 1);

m = await ask('parse', { text: 'x', manifestUrl: `${base}/dictionaries/nope/manifest.json` });
assert.equal(m.type, 'error');
assert.equal(m.error.retryable, true);

m = await ask('badtype', {});
assert.equal(m.type, 'error');
assert.equal(m.error.code, 'bad_request');

w.terminate();
server.close();
console.log('worker contract E2E OK');
