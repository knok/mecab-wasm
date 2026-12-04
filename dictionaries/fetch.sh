#!/usr/bin/env bash
# Fetch and unpack the mecab dictionary used by the demo/tests.
# Binary dictionary files are NOT committed to git (249MB); this script
# rebuilds dictionaries/<name>/ from the pinned upstream artifact.
#
# Usage: ./fetch.sh unidic-lite
set -euo pipefail
cd "$(dirname "$0")"

NAME="${1:-unidic-lite}"
case "$NAME" in
  unidic-lite)
    VERSION=1.0.8
    SHA256=db9d4572d9fdd4d00a97949d4b0741ec480ee05a7e7e2e32f547500dae27b245
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    pip download "unidic-lite==$VERSION" -d "$TMP" --no-deps -q
    echo "$SHA256  $TMP/unidic-lite-$VERSION.tar.gz" | sha256sum -c -
    tar xzf "$TMP/unidic-lite-$VERSION.tar.gz" -C "$TMP"
    mkdir -p "$NAME"
    cp -r "$TMP/unidic-lite-$VERSION/unidic_lite/dicdir/." "$NAME/"
    cp "$TMP/unidic-lite-$VERSION/LICENSE" "$TMP/unidic-lite-$VERSION/LICENSE.unidic" "$NAME/"
    ;;
  *) echo "unknown dictionary: $NAME" >&2; exit 1 ;;
esac

cd "$NAME"
for f in dicrc sys.dic unk.dic char.bin left-id.def right-id.def matrix.bin rewrite.def mecabrc; do
  [ -f "$f" ] || { echo "missing dictionary file: $f" >&2; exit 1; }
done
sha256sum dicrc mecabrc sys.dic unk.dic char.bin left-id.def right-id.def matrix.bin rewrite.def > SHA256SUMS
python3 - "$NAME" <<'EOF'
import json, os, sys
name = sys.argv[1]
sums = dict(reversed(l.split()) for l in open("SHA256SUMS"))
order = ["dicrc","mecabrc","sys.dic","unk.dic","char.bin",
         "left-id.def","right-id.def","matrix.bin","rewrite.def"]
files = [{"name": f, "size": os.path.getsize(f), "sha256": sums[f]} for f in order]
manifest = {
    "name": name,
    "version": open("version").read().strip(),
    "charset": "utf8",  # self-described in sys.dic header (verified 2026-12-04)
    "format": "mecab-0.996",
    "files": files,
    "totalBytes": sum(f["size"] for f in files),
    "license": "see LICENSE.unidic (UniDic) and BSD",
}
json.dump(manifest, open("manifest.json", "w"), indent=1, ensure_ascii=False)
EOF
echo "OK: $NAME ($(du -sh . | cut -f1))"
