// Node smoke test: loads dist/mecab.js, materializes the dictionary into
// MEMFS, runs a parse, prints lines + RSS. Mirrors what the browser wrapper
// does (src/js/index.js). Run: node tests-wasm/smoke-node.mjs
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { default: createMeCabModule } = await import(
  new URL('../dist/mecab.js', import.meta.url).href);

const DIC = path.join(root, 'dictionaries', process.env.MECAB_DIC || 'unidic-lite');
const mod = await createMeCabModule({ locateFile: (f) => new URL(`../dist/${f}`, import.meta.url).href });

const { FS } = mod;
FS.mkdir('/dic');
FS.mkdir('/dic/dicdir');
FS.writeFile('/mecabrc', '');
// file set comes from the dictionary manifest (ipadic has no .def files;
// unidic-lite does) — same source of truth as the browser wrapper.
const manifest = JSON.parse(readFileSync(path.join(DIC, 'manifest.json'), 'utf8'));
for (const f of manifest.files.map((x) => x.name)) {
  FS.writeFile(`/dic/dicdir/${f}`, readFileSync(path.join(DIC, f)));
}
const argPtr = mod._malloc(256);
mod.stringToUTF8(`--dicdir=/dic/dicdir --rcfile=/mecabrc`, argPtr, 256);
const mecab = mod._mecab_new2(argPtr);
if (!mecab) {
  console.log('fs /dic/dicdir:', FS.readdir('/dic/dicdir').join(' '));
  console.log('fs /:', FS.readdir('/').join(' '));
  console.error('mecab_new2 failed:', JSON.stringify(mod.UTF8ToString(mod._mecab_strerror(0))));
  process.exit(1);
}

function parse(text) {
  const inPtr = mod._malloc(mod.lengthBytesUTF8(text) + 1);
  mod.stringToUTF8(text, inPtr, mod.lengthBytesUTF8(text) + 1);
  const outPtr = mod._mecab_sparse_tostr2(mecab, inPtr, mod.lengthBytesUTF8(text));
  const result = mod.UTF8ToString(outPtr);
  mod._free(inPtr);
  return result;
}

const input = 'すもももももももものうち 東京で新しいアプリを作る';
const out = parse(input);
console.log(out);
if (!out.includes('スモモ')) { console.error('SMOKE FAIL: unexpected output'); process.exit(1); }
if (out.split('\n').length !== 15) { console.error('SMOKE FAIL: line count', out.split('\n').length); process.exit(1); }
const nbestPtr = mod._malloc(mod.lengthBytesUTF8(input) + 1);
mod.stringToUTF8(input, nbestPtr, mod.lengthBytesUTF8(input) + 1);
const nbest = mod.UTF8ToString(mod._mecab_nbest_sparse_tostr2(mecab, 3, nbestPtr, mod.lengthBytesUTF8(input)));
mod._free(nbestPtr);
const nbestCount = nbest.split('\n').filter(l => l === 'EOS').length;
if (nbestCount < 3) { console.error('NBEST FAIL: got', nbestCount, 'out=', JSON.stringify(nbest.slice(0,200)), 'err=', JSON.stringify(mod.UTF8ToString(mod._mecab_strerror(mecab)))); process.exit(1); }
console.log(`nbest ok: ${nbestCount} results`);
mod._mecab_destroy(mecab);
console.log(`RSS after parse: ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`);
console.log('SMOKE OK');
