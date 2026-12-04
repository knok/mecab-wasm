(() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  function __accessProp(key) {
    return this[key];
  }
  var __toCommonJS = (from) => {
    var entry = (__moduleCache ??= new WeakMap).get(from), desc;
    if (entry)
      return entry;
    entry = __defProp({}, "__esModule", { value: true });
    if (from && typeof from === "object" || typeof from === "function") {
      for (var key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(entry, key))
          __defProp(entry, key, {
            get: __accessProp.bind(from, key),
            enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
          });
    }
    __moduleCache.set(from, entry);
    return entry;
  };
  var __moduleCache;
  var __returnValue = (v) => v;
  function __exportSetter(name, newValue) {
    this[name] = __returnValue.bind(null, newValue);
  }
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, {
        get: all[name],
        enumerable: true,
        configurable: true,
        set: __exportSetter.bind(all, name)
      });
  };

  // sw/classic-entry.js
  var exports_classic_entry = {};
  __export(exports_classic_entry, {
    MeCabError: () => MeCabError,
    createMeCab: () => createMeCab,
    createMeCabClassic: () => createMeCabClassic,
    isTooLong: () => isTooLong,
    validateParseRequest: () => validateParseRequest
  });

  // src/js/index.js
  var NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  var MAX_INPUT_BYTES = 10 * 1024;

  class MeCabError extends Error {
    constructor(code, message, { retryable = false, availableDicts } = {}) {
      super(message);
      this.code = code;
      this.retryable = retryable;
      if (availableDicts)
        this.availableDicts = availableDicts;
    }
  }
  function validateManifest(m) {
    if (!m || typeof m.name !== "string" || !NAME_RE.test(m.name)) {
      throw new MeCabError("bad_manifest", `invalid dictionary name: ${m && m.name}`);
    }
    if (!Array.isArray(m.files) || m.files.length === 0) {
      throw new MeCabError("bad_manifest", "manifest.files missing or empty");
    }
    for (const f of m.files) {
      if (!NAME_RE.test(f.name)) {
        throw new MeCabError("bad_manifest", `invalid file name in manifest: ${f.name}`);
      }
      if (!Number.isInteger(f.size) || f.size < 0) {
        throw new MeCabError("bad_manifest", `invalid size for ${f.name}`);
      }
    }
    return m;
  }
  async function sha256(buf) {
    const h = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function safeAbsoluteUrl(u) {
    try {
      return new URL(u);
    } catch {
      return new URL(u, globalThis.location.href);
    }
  }
  async function createMeCab(opts) {
    const {
      manifestUrl,
      dicBase,
      wasmUrl,
      onProgress = () => {},
      verifyHashes = true,
      fetchFn = (...a) => fetch(...a),
      moduleLoader = null
    } = opts;
    const factory = moduleLoader || (async (o) => {
      const base = globalThis.location && globalThis.location.href;
      if (!base) {
        throw new MeCabError("bad_config", "no global location: pass moduleLoader explicitly (node tests) — browsers rely on the default");
      }
      const u = new URL("/dist/mecab.js", base).href;
      return (await import(u)).default(o);
    });
    let manifest;
    try {
      const res = await fetchFn(manifestUrl, { cache: "no-cache" });
      if (!res.ok) {
        throw new MeCabError("dict_fetch", `manifest fetch failed: ${res.status} ${manifestUrl}`, { retryable: true });
      }
      manifest = validateManifest(await res.json());
    } catch (e) {
      if (e instanceof MeCabError)
        throw e;
      throw new MeCabError("dict_fetch", `manifest fetch failed: ${e.message}`, { retryable: true });
    }
    const mod = await factory({
      ...wasmUrl ? { locateFile: () => wasmUrl } : {}
    });
    const { FS } = mod;
    const manifestAbs = safeAbsoluteUrl(manifestUrl);
    const dictBase = new URL(dicBase || ".", manifestAbs).href;
    FS.mkdir("/dic");
    FS.mkdir(`/dic/${manifest.name}`);
    FS.writeFile("/mecabrc", "");
    for (const f of manifest.files) {
      const url = new URL(f.name, dictBase).href;
      let res;
      try {
        res = await fetchFn(url);
      } catch (e) {
        throw new MeCabError("dict_fetch", `fetch failed for ${f.name}: ${e.message}`, { retryable: true });
      }
      if (!res.ok) {
        throw new MeCabError("dict_fetch", `fetch failed for ${f.name}: ${res.status}`, { retryable: true });
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength !== f.size) {
        throw new MeCabError("dict_corrupt", `${f.name}: size ${buf.byteLength} != manifest ${f.size}`);
      }
      if (verifyHashes && f.sha256) {
        const got = await sha256(buf);
        if (got !== f.sha256) {
          throw new MeCabError("dict_corrupt", `${f.name}: sha256 mismatch`);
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
      const msg = mod.UTF8ToString(mod._mecab_strerror(0)) || "unknown init error";
      throw new MeCabError("init_failed", `mecab init failed: ${msg}`);
    }
    let dead = false;
    const assertAlive = () => {
      if (dead)
        throw new MeCabError("destroyed", "tagger already destroyed");
    };
    const callWasm = (fn, text) => {
      assertAlive();
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_INPUT_BYTES) {
        throw new MeCabError("input_too_long", `input exceeds ${MAX_INPUT_BYTES} bytes`, {});
      }
      const inPtr = mod._malloc(bytes + 1);
      try {
        mod.stringToUTF8(text, inPtr, bytes + 1);
        const outPtr = fn(inPtr, bytes);
        if (!outPtr) {
          throw new MeCabError("parse_failed", mod.UTF8ToString(mod._mecab_strerror(handle)) || "parse failed");
        }
        return mod.UTF8ToString(outPtr);
      } finally {
        mod._free(inPtr);
      }
    };
    return {
      manifest,
      charset: manifest.charset,
      parse(text) {
        return callWasm((p, len) => mod._mecab_sparse_tostr2(handle, p, len), text);
      },
      parseNBest(text, n = 5) {
        const all = callWasm((p, len) => mod._mecab_nbest_sparse_tostr2(handle, n, p, len), text);
        const results = [];
        let cur = "";
        for (const line of all.split(`
`)) {
          if (line === "EOS") {
            results.push(cur.replace(/\n$/, ""));
            cur = "";
          } else
            cur += line + `
`;
        }
        if (cur.trim())
          results.push(cur.replace(/\n$/, ""));
        return results.slice(0, n);
      },
      parseLines(text) {
        const out = [];
        for (const line of this.parse(text).split(`
`)) {
          if (line === "EOS" || line === "")
            continue;
          const cols = line.split("\t");
          out.push({ surface: cols[0], cols });
        }
        return out;
      },
      destroy() {
        if (!dead) {
          mod._mecab_destroy(handle);
          dead = true;
        }
      }
    };
  }

  // sw/api.js
  var MAX_INPUT_BYTES2 = 10 * 1024;
  function validateParseRequest(body) {
    if (body === null || typeof body !== "object") {
      return { code: "bad_request", message: "expected JSON object", status: 400 };
    }
    if (typeof body.text !== "string") {
      return { code: "bad_request", message: "text must be a string", status: 400 };
    }
    if (body.n !== undefined && (!Number.isInteger(body.n) || body.n < 1 || body.n > 16)) {
      return { code: "bad_request", message: "n must be an integer in [1,16]", status: 400 };
    }
    return null;
  }
  function isTooLong(text) {
    return new TextEncoder().encode(text).length > MAX_INPUT_BYTES2;
  }

  // sw/classic-entry.js
  function createMeCabClassic(opts) {
    return createMeCab({ ...opts, moduleLoader: (o) => globalThis.createMeCabModule(o) });
  }
  self.MecabWasm = {
    createMeCab,
    createMeCabClassic,
    MeCabError,
    validateParseRequest,
    isTooLong
  };
})();
