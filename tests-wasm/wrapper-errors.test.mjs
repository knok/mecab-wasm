// Wrapper error-contract tests (no network; injected fetch).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMeCab, MeCabError, NAME_RE } from '../src/js/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIC = path.join(root, 'dictionaries/unidic-lite');
const read = (p) => readFileSync(p);
const okJson = (o) => ({ ok: true, status: 200, async json() { return o; },
                         async arrayBuffer() { const b = Buffer.from(JSON.stringify(o)); return b.buffer.slice(b.byteOffset, b.byteOffset+b.byteLength); } });
const notOk = (code) => ({ ok: false, status: code, async json() { throw new Error('no'); },
                           async arrayBuffer() { throw new Error('no'); } });
const fileFetcher = (base) => async (url) => {
  const p = decodeURIComponent(new URL(url).pathname);
  try {
    const buf = read(p);
    return { ok: true, status: 200,
      async json() { return JSON.parse(buf.toString()); },
      async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); } };
  } catch { return notOk(404); }
};
const moduleLoader = (o) => import('../dist/mecab.js').then((m) => m.default(o));
const manifestUrl = new URL(`file://${path.join(DIC, 'manifest.json')}`).href;
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('name regex rejects traversal', () => {
  assert(!NAME_RE.test('../evil'));
  assert(!NAME_RE.test('a/b'));
  assert(!NAME_RE.test(''));
  assert(NAME_RE.test('unidic-lite'));
});

await t('manifest 404 -> dict_fetch retryable', async () => {
  await assert.rejects(
    createMeCab({ moduleLoader, manifestUrl, fetchFn: () => Promise.resolve(notOk(404)) }),
    (e) => e instanceof MeCabError && e.code === 'dict_fetch' && e.retryable === true);
});

await t('bad file name in manifest -> bad_manifest', async () => {
  const m = JSON.parse(read(path.join(DIC, 'manifest.json')).toString());
  m.files[0].name = '../evil';
  await assert.rejects(
    createMeCab({ moduleLoader, manifestUrl, fetchFn: (u) => u === manifestUrl ? Promise.resolve(okJson(m)) : fileFetcher()(u) }),
    (e) => e.code === 'bad_manifest');
});

await t('hash mismatch -> dict_corrupt', async () => {
  const m = JSON.parse(read(path.join(DIC, 'manifest.json')).toString());
  m.files[0].sha256 = '0'.repeat(64);
  await assert.rejects(
    createMeCab({ moduleLoader, manifestUrl, fetchFn: (u) => u === manifestUrl ? Promise.resolve(okJson(m)) : fileFetcher()(u) }),
    (e) => e.code === 'dict_corrupt');
});

await t('size mismatch -> dict_corrupt', async () => {
  const m = JSON.parse(read(path.join(DIC, 'manifest.json')).toString());
  m.files[0].size = 12345678;
  await assert.rejects(
    createMeCab({ moduleLoader, manifestUrl, fetchFn: (u) => u === manifestUrl ? Promise.resolve(okJson(m)) : fileFetcher()(u) }),
    (e) => e.code === 'dict_corrupt');
});

await t('input over limit -> input_too_long; empty input ok; parse before destroy', async () => {
  const mecab = await createMeCab({ moduleLoader, manifestUrl, fetchFn: fileFetcher(), verifyHashes: true });
  const r = mecab.parse('');
  assert(typeof r === 'string');
  assert.throws(() => mecab.parse('あ'.repeat(20001)), (e) => e.code === 'input_too_long');
  mecab.destroy();
  assert.throws(() => mecab.parse('test'), (e) => e.code === 'destroyed');
});

console.log(`wrapper tests: ${n} passed`);
