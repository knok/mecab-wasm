// T2 (P1): native <-> wasm output parity harness.
// Runs the native mecab CLI (built from the same vendored source + same
// unidic-lite dicdir) over tests-wasm/sentences.txt, then parses each line
// through the wasm wrapper, and asserts byte-identical results.
// Requires: dictionaries fetched (./dictionaries/fetch.sh <name>) and
// native built: (cd third_party/mecab-0.996 && mkdir -p build-native &&
// cd build-native && ../configure --disable-shared && make -C src mecab)
// Dictionary: MECAB_DIC env selects dictionaries/<name> (default unidic-lite;
// CI runs with ipadic — unidic is not fetched in CI).
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMeCab } from '../src/js/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIC = path.join(root, 'dictionaries', process.env.MECAB_DIC || 'unidic-lite');
const sentences = readFileSync(path.join(root, 'tests-wasm/sentences.txt'), 'utf8')
  .split('\n').filter((l) => l !== '');

// --- native ---
const nativeOut = execFileSync(
  path.join(root, 'third_party/mecab-0.996/build-native/src/mecab'),
  [`--rcfile=${path.join(DIC, 'mecabrc')}`, `--dicdir=${DIC}`, '-l', '0'],
  { input: sentences.join('\n') + '\n', maxBuffer: 128 * 1024 * 1024 }
).toString();

function splitByEOS(text) {
  const out = [];
  let cur = [];
  for (const line of text.split('\n')) {
    if (line === 'EOS') { out.push(cur.join('\n')); cur = []; }
    else cur.push(line);
  }
  return out;
}

// --- wasm ---
const fetchFn = async (url) => {
  const p = decodeURIComponent(new URL(url).pathname);
  try {
    const buf = readFileSync(p);
    return { ok: true, status: 200, async json() { return JSON.parse(buf.toString()); },
             async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); } };
  } catch { return { ok: false, status: 404 }; }
};
const mecab = await createMeCab({
  moduleLoader: (o) => import('../dist/mecab.js').then((m) => m.default(o)),
  manifestUrl: new URL(`file://${path.join(DIC, 'manifest.json')}`).href,
  fetchFn,
});

let failures = 0;
sentences.forEach((s, i) => {
  const wasmRes = splitByEOS(mecab.parse(s) + '\n')[0];
  const nativeRes = splitByEOS(nativeOut)[i];
  if (wasmRes !== nativeRes) {
    failures++;
    console.error(`MISMATCH line ${i + 1}: ${JSON.stringify(s)}`);
    console.error(' native:', JSON.stringify(nativeRes));
    console.error(' wasm  :', JSON.stringify(wasmRes));
  }
});
mecab.destroy();
console.log(`parity: ${sentences.length} sentences, ${failures} mismatches`);
if (failures) process.exit(1);
if (splitByEOS(nativeOut).length !== sentences.length) {
  console.error('native result count mismatch', splitByEOS(nativeOut).length);
  process.exit(1);
}
console.log('PARITY OK');
