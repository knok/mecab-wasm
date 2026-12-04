#!/usr/bin/env bash
# run all automated checks (needs: dictionaries fetched, native built for parity)
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -x third_party/mecab-0.996/build-native/src/mecab ]; then
  echo "native mecab not built (needed by parity). Build with:"
  echo "  (cd third_party/mecab-0.996 && mkdir -p build-native && cd build-native && ../configure --disable-shared && make -C src mecab)" >&2
  exit 1
fi
node --max-old-space-size=4096 tests-wasm/smoke-node.mjs
node --max-old-space-size=4096 tests-wasm/parity.mjs
node tests-wasm/api-contract.test.mjs
node --max-old-space-size=4096 tests-wasm/wrapper-errors.test.mjs
echo "== browser e2e (skipped unless bun+playwright available) =="
if command -v bun >/dev/null 2>&1 && bun -e "await import(process.env.PLAYWRIGHT_MODULE||'playwright')" >/dev/null 2>&1; then
  bun tests-wasm/browser-e2e.mjs
else
  echo "SKIP browser-e2e (install bun + playwright to run)"
fi

node --max-old-space-size=4096 bench/parse-bench.mjs
echo "ALL CHECKS PASSED"
