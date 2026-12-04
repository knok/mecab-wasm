#!/usr/bin/env bash
# bundle the ESM wrapper into a classic script for the ServiceWorker
set -euo pipefail
cd "$(dirname "$0")/.."
bun build sw/classic-entry.js --target=browser --format=iife \
  --outfile=dist/mecab-sw-bundle.js
echo "built dist/mecab-sw-bundle.js ($(du -h dist/mecab-sw-bundle.js | cut -f1))"
