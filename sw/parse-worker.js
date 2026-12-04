// Parse worker: owns the MeCab instance(s) — Service Workers can't (they get
// terminated). Requests are handled strictly FIFO. One active instance keyed
// by manifest URL: switching dictionary destroys the previous instance.
import { createMeCab, MeCabError } from '../src/js/index.js';

let instKey = null;
let instPromise = null;

function ensureInstance(manifestUrl) {
  if (instPromise && instKey === manifestUrl) return instPromise;
  const prev = instPromise;          // dictionary switch: release the old one
  instKey = manifestUrl;
  instPromise = createMeCab({
    manifestUrl,
    onProgress: (p) => self.postMessage({ type: 'progress', payload: p }),
  }).catch((e) => {
    if (instKey === manifestUrl) { instKey = null; instPromise = null; }
    throw e;
  });
  if (prev) prev.then((i) => i.destroy()).catch(() => {});
  return instPromise;
}

self.onmessage = async (e) => {
  const { id, type, payload } = e.data;
  try {
    if (type === 'parse') {
      const i = await ensureInstance(payload.manifestUrl);
      const result = payload.n
        ? { results: i.parseNBest(payload.text, payload.n) }
        : { result: i.parse(payload.text) };
      self.postMessage({ type: 'ok', id, payload: result });
    } else {
      throw new MeCabError('bad_request', `unknown message type: ${type}`);
    }
  } catch (err) {
    self.postMessage({
      type: 'error', id,
      error: {
        code: err.code || 'internal',
        message: err.message || String(err),
        retryable: !!err.retryable,
      },
    });
  }
};
