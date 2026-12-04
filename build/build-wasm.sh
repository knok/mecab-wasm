#!/usr/bin/env bash
# Build libmecab (runtime subset) + JS glue into dist/mecab.js|.wasm
# Requires emscripten (emsdk latest; built with 7.0.1, pinned below).
# Upstream sources in third_party/mecab-0.996 are NEVER modified.
set -euo pipefail
cd "$(dirname "$0")/.."

EMSDK_VERSION="5.0.2"   # informational; verify with `emcc --version`
if ! command -v em++ >/dev/null 2>&1; then
  if [ -f "$HOME/emsdk/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/emsdk/emsdk_env.sh" >/dev/null
  else
    echo "em++ not found. Install emsdk: git clone --depth 1 https://github.com/emscripten-core/emsdk.git ~/emsdk && (cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest)" >&2
    exit 1
  fi
fi
SRC=third_party/mecab-0.996/src
OBJ=build/obj-wasm
OUT=dist
mkdir -p "$OBJ" "$OUT"

# Runtime subset of libmecab (learner/lbfgs/eval/dictionary-compiler-tools
# excluded: they are training tools, not tagger runtime).
SOURCES="
viterbi.cpp tagger.cpp utils.cpp iconv_utils.cpp dictionary_rewriter.cpp
context_id.cpp connector.cpp nbest_generator.cpp writer.cpp
string_buffer.cpp param.cpp tokenizer.cpp char_property.cpp
dictionary.cpp libmecab.cpp
"

CXXFLAGS="-O2 -Wall -std=c++03 -DHAVE_CONFIG_H -DDIC_VERSION=102 -DMECAB_DEFAULT_RC=\"/mecabrc\" -Ibuild -I$SRC"

for f in $SOURCES; do
  o="$OBJ/${f%.cpp}.o"
  if [ -f "$o" ] && [ "$o" -nt "$SRC/$f" ]; then continue; fi
  em++ $CXXFLAGS -c "$SRC/$f" -o "$o"
done

rm -f "$OUT"/mecab.wasm.debug.wasm
em++ $CXXFLAGS "$OBJ"/*.o -o "$OUT/mecab.js" \
  -s MODULARIZE=1 -s EXPORT_ES6=1 -s EXPORT_NAME=createMeCabModule \
  -s ENVIRONMENT='web,worker,node' \
  -s FORCE_FILESYSTEM=1 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=1GB \
  -s STACK_SIZE=8MB \
  -s EXPORTED_FUNCTIONS='[_mecab_new2,_mecab_sparse_tostr2,_mecab_nbest_sparse_tostr2,_mecab_strerror,_mecab_destroy,_free,_malloc]' \
  -s EXPORTED_RUNTIME_METHODS='[FS,stringToUTF8,UTF8ToString,lengthBytesUTF8]' \
  -s FILESYSTEM=1

# classic (non-ES6) glue for the ServiceWorker (importScripts only)
em++ $CXXFLAGS "$OBJ"/*.o -o "$OUT/mecab-classic.js" \
  -s MODULARIZE=1 -s EXPORT_NAME=createMeCabModule \
  -s ENVIRONMENT='web,worker' \
  -s FORCE_FILESYSTEM=1 -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=1GB \
  -s STACK_SIZE=8MB \
  -s EXPORTED_FUNCTIONS='[_mecab_new2,_mecab_sparse_tostr2,_mecab_nbest_sparse_tostr2,_mecab_strerror,_mecab_destroy,_free,_malloc]' \
  -s EXPORTED_RUNTIME_METHODS='[FS,stringToUTF8,UTF8ToString,lengthBytesUTF8]'

echo "built: $OUT/mecab.js ($(du -h "$OUT/mecab.wasm" | cut -f1) wasm)"
