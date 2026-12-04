// bench: parse all sentences through the wasm wrapper; report p50/p95 + RSS.
// Budget (from plan): 1KB-text p50 <= 100ms on desktop.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMeCab } from '../src/js/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIC = path.join(root, 'dictionaries', process.env.MECAB_DIC || 'unidic-lite');
const fetchFn = async (url) => {
  const p = decodeURIComponent(new URL(url).pathname);
  try {
    const buf = readFileSync(p);
    return { ok: true, status: 200,
      async json() { return JSON.parse(buf.toString()); },
      async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); } };
  } catch { return { ok: false, status: 404 }; }
};

const t0 = Date.now();
const mecab = await createMeCab({
  moduleLoader: (o) => import('../dist/mecab.js').then((mm) => mm.default(o)),
  manifestUrl: new URL(`file://${path.join(DIC, 'manifest.json')}`).href, fetchFn,
});
console.log(`init(load dictionary): ${Date.now() - t0} ms`);

const sentences = readFileSync(path.join(root, 'tests-wasm/sentences.txt'), 'utf8')
  .split('\n').filter((l) => l !== '');
const times = [];
for (const s of sentences) {
  const a = performance.now();
  mecab.parse(s);
  times.push(performance.now() - a);
}
times.sort((a, b) => a - b);
const pct = (p) => times[Math.floor(times.length * p)].toFixed(1);
console.log(`sentences: ${times.length}  p50: ${pct(0.50)}ms  p95: ${pct(0.95)}ms  max: ${times.at(-1).toFixed(1)}ms`);
console.log(`RSS: ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`);
mecab.destroy();
