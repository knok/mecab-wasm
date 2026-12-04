// Classic-script entry for the ServiceWorker bundle.
// Build: bun build --target browser --format iife --global-name MecabWasm \
//          sw/classic-entry.js --outfile dist/mecab-sw-bundle.js
// (ServiceWorkerGlobalScope disallows import()/module workers of SWs,
//  so sw.js is classic and consumes the exported namespace via importScripts.)
import { createMeCab, MeCabError } from '../src/js/index.js';
import { validateParseRequest, isTooLong } from './api.js';

export function createMeCabClassic(opts) {
  return createMeCab({ ...opts, moduleLoader: (o) => globalThis.createMeCabModule(o) });
}

export { createMeCab, MeCabError, validateParseRequest, isTooLong };

// bun's --global-name is unreliable in iife output; expose the namespace explicitly.
self.MecabWasm = { createMeCab, createMeCabClassic, MeCabError,
                   validateParseRequest, isTooLong };
