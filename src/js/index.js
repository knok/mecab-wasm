// mecab-wasm JS wrapper.
// One place for: dictionary manifest fetch/validation, MEMFS materialization,
// tagger creation, parse/nbest, and the error contract.
// Used by sw/worker.js and by tests. Browser/node agnostic (needs fetch+crypto).

import createMeCabModule from '../../dist/mecab.js';

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/; // no '/', no '..'
export const MAX_INPUT_BYTES = 10 * 1024; // SW layer returns 413 above this

export class MeCabError extends Error {
  constructor(code, message, { retryable = false, availableDicts } = {}) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    if (availableDicts) this.availableDicts = availableDicts;
  }
}

function validateManifest(m) {
  if (!m || typeof m.name !== 'string' || !NAME_RE.test(m.name)) {
    throw new MeCabError('bad_manifest', `invalid dictionary name: ${m && m.name}`);
  }
  if (!Array.isArray(m.files) || m.files.length === 0) {
    throw new MeCabError('bad_manifest', 'manifest.files missing or empty');
  }
  for (const f of m.files) {
    if (!NAME_RE.test(f.name)) {
      throw new MeCabError('bad_manifest', `invalid file name in manifest: ${f.name}`);
    }
    if (!Number.isInteger(f.size) || f.size < 0) {
      throw new MeCabError('bad_manifest', `invalid size for ${f.name}`);
    }
  }
  return m;
}

async function sha256(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param opts
 *   manifestUrl   URL of dictionaries/<name>/manifest.json
 *   dicBase       optional base URL override for dictionary files
 *   wasmUrl       URL of dist/mecab.wasm (defaults: relative to this module)
 *   onProgress    ({file, received, totalBytes}) => void  (download progress)
 *   verifyHashes  fetch+hash check each file against manifest (default true)
 *   fetchFn       injectable fetch (tests)
 */
export async function createMeCab(opts) {
  const {
    manifestUrl, dicBase, wasmUrl,
    onProgress = () => {}, verifyHashes = true,
    fetchFn = (...a) => fetch(...a),
  } = opts;

  const mod = await createMeCabModule({
    locateFile: (f) => wasmUrl || new URL(`../../dist/${f}`, import.meta.url).href,
  });

  let manifest;
  try {
    const res = await fetchFn(manifestUrl, { cache: 'no-cache' });
    if (!res.ok) {
      throw new MeCabError('dict_fetch', `manifest fetch failed: ${res.status} ${manifestUrl}`, { retryable: true });
    }
    manifest = validateManifest(await res.json());
  } catch (e) {
    if (e instanceof MeCabError) throw e;
    throw new MeCabError('dict_fetch', `manifest fetch failed: ${e.message}`, { retryable: true });
  }

  const { FS } = mod;
  FS.mkdir('/dic');
  FS.mkdir(`/dic/${manifest.name}`);
  FS.writeFile('/mecabrc', '');

  for (const f of manifest.files) {
    const url = dicBase ? new URL(f.name, dicBase).href
                        : new URL(f.name, manifestUrl).href;
    let res;
    try {
      res = await fetchFn(url);
    } catch (e) {
      throw new MeCabError('dict_fetch', `fetch failed for ${f.name}: ${e.message}`, { retryable: true });
    }
    if (!res.ok) {
      throw new MeCabError('dict_fetch', `fetch failed for ${f.name}: ${res.status}`, { retryable: true });
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength !== f.size) {
      throw new MeCabError('dict_corrupt', `${f.name}: size ${buf.byteLength} != manifest ${f.size}`);
    }
    if (verifyHashes && f.sha256) {
      const got = await sha256(buf);
      if (got !== f.sha256) {
        throw new MeCabError('dict_corrupt', `${f.name}: sha256 mismatch`);
      }
    }
    FS.writeFile(`/dic/${manifest.name}/${f.name}`, new Uint8Array(buf));
    onProgress({ file: f.name, received: buf.byteLength, totalBytes: manifest.totalBytes });
  }

  const arg = `--dicdir=/dic/${manifest.name} --rcfile=/mecabrc`;
  const argPtr = mod._malloc(arg.length + 1);
  mod.stringToUTF8(arg, argPtr, arg.length + 1);
  const handle = mod._mecab_new2(argPtr);
  mod._free(argPtr);
  if (!handle) {
    const msg = mod.UTF8ToString(mod._mecab_strerror(0)) || 'unknown init error';
    throw new MeCabError('init_failed', `mecab init failed: ${msg}`);
  }

  let dead = false;
  const assertAlive = () => {
    if (dead) throw new MeCabError('destroyed', 'tagger already destroyed');
  };
  const callWasm = (fn, text) => {
    assertAlive();
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > MAX_INPUT_BYTES) {
      throw new MeCabError('input_too_long', `input exceeds ${MAX_INPUT_BYTES} bytes`, {});
    }
    const inPtr = mod._malloc(bytes + 1);
    try {
      mod.stringToUTF8(text, inPtr, bytes + 1);
      const outPtr = fn(inPtr, bytes);
      if (!outPtr) {
        throw new MeCabError('parse_failed', mod.UTF8ToString(mod._mecab_strerror(handle)) || 'parse failed');
      }
      return mod.UTF8ToString(outPtr);
    } finally {
      mod._free(inPtr);
    }
  };

  return {
    manifest,
    charset: manifest.charset,

    /** raw TSV string, mecab unidic-format (one line per morpheme, ends EOS) */
    parse(text) {
      return callWasm((p, len) => mod._mecab_sparse_tostr2(handle, p, len), text);
    },

    /** array of raw TSV results (n-best) */
    parseNBest(text, n = 5) {
      const all = callWasm((p, len) => mod._mecab_nbest_sparse_tostr2(handle, n, p, len), text);
      const results = [];
      let cur = '';
      for (const line of all.split('\n')) {
        if (line === 'EOS') { results.push(cur.replace(/\n$/, '')); cur = ''; }
        else cur += line + '\n';
      }
      if (cur.trim()) results.push(cur.replace(/\n$/, ''));
      return results.slice(0, n);
    },

    /** parse into objects: {surface, cols[]} per line (header is dictionary-specific) */
    parseLines(text) {
      const out = [];
      for (const line of this.parse(text).split('\n')) {
        if (line === 'EOS' || line === '') continue;
        const cols = line.split('\t');
        out.push({ surface: cols[0], cols });
      }
      return out;
    },

    destroy() {
      if (!dead) { mod._mecab_destroy(handle); dead = true; }
    },
  };
}

/** native-compatible TSV (same bytes as mecab CLI stdout without trailing EOS) */
export function toTSV(parseRaw) {
  return parseRaw.replace(/\nEOS\n?$/, '').replace(/\n$/, '');
}
