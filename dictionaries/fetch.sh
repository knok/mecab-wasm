#!/usr/bin/env bash
# Fetch and unpack a mecab dictionary for the demo/tests.
# Binary dictionary files are NOT committed to git (ipadic ~52MB,
# unidic-lite ~249MB); this script rebuilds dictionaries/<name>/ from the
# pinned upstream artifact (sha256-pinned) and writes manifest.json.
#
# Usage: ./fetch.sh [ipadic|unidic-lite]   (default: ipadic — the small
# default dictionary; unidic-lite is local-only, too big for GitHub Pages)
set -euo pipefail
cd "$(dirname "$0")"

NAME="${1:-ipadic}"
case "$NAME" in
  unidic-lite)
    VERSION=1.0.8
    SHA256=db9d4572d9fdd4d00a97949d4b0741ec480ee05a7e7e2e32f547500dae27b245
    ARTIFACT="unidic-lite-$VERSION.tar.gz"
    FILES="dicrc mecabrc sys.dic unk.dic char.bin left-id.def right-id.def matrix.bin rewrite.def"
    FALLBACK_VERSION=2.1.2
    LICENSE_NOTE="see LICENSE.unidic (UniDic) and BSD"
    ;;
  ipadic)
    VERSION=1.0.0   # ipadic-py (polm/ipadic-py), compiled UTF-8 dicdir of IPA dict 2.7.0-20070801
    SHA256=f5923d31eca6131acaaf18ed28d8998665b1347b640d3a6476f64650e9a71c07
    ARTIFACT="ipadic-$VERSION.tar.gz"
    FILES="dicrc mecabrc sys.dic unk.dic char.bin matrix.bin"
    FALLBACK_VERSION=2.7.0-20070801
    LICENSE_NOTE="see COPYING (NAIST/ICOT conditions)"
    ;;
  *) echo "unknown dictionary: $NAME (try: ipadic | unidic-lite)" >&2; exit 1 ;;
esac

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
pip download "$NAME==$VERSION" -d "$TMP" --no-deps -q
echo "$SHA256  $TMP/$ARTIFACT" | sha256sum -c -
tar xzf "$TMP/$ARTIFACT" -C "$TMP"
mkdir -p "$NAME"
case "$NAME" in
  unidic-lite)
    cp -r "$TMP/unidic-lite-$VERSION/unidic_lite/dicdir/." "$NAME/"
    cp "$TMP/unidic-lite-$VERSION/LICENSE" "$TMP/unidic-lite-$VERSION/LICENSE.unidic" "$NAME/"
    ;;
  ipadic)
    cp -r "$TMP/ipadic-$VERSION/ipadic/dicdir/." "$NAME/"
    ;;
esac

cd "$NAME"
for f in $FILES; do
  [ -f "$f" ] || { echo "missing dictionary file: $f" >&2; exit 1; }
done
sha256sum $FILES > SHA256SUMS
python3 - "$NAME" "$FALLBACK_VERSION" "$LICENSE_NOTE" $FILES <<'EOF'
import json, os, sys
name, fallback_version, license_note = sys.argv[1], sys.argv[2], sys.argv[3]
order = sys.argv[4:]
sums = dict(reversed(l.split()) for l in open("SHA256SUMS"))

# charset must be declared utf8 in the sys.dic header (mecab 0.996
# DictionaryDataHeader.charset, 8 bytes at offset 40); a wrong-charset
# dictionary would silently garble every parse, so fail the fetch instead.
with open("sys.dic", "rb") as f:
    f.seek(40)
    charset = f.read(8).rstrip(b"\x00").decode("ascii", "replace")
if charset != "utf8":
    sys.exit(f"sys.dic header charset is {charset!r}, expected 'utf8' — refusing {name}")

version = open("version").read().strip() or fallback_version
files = [{"name": f, "size": os.path.getsize(f), "sha256": sums[f]} for f in order]
manifest = {
    "name": name,
    "version": version,
    "charset": "utf8",  # verified against the sys.dic header above
    "format": "mecab-0.996",
    "files": files,
    "totalBytes": sum(f["size"] for f in files),
    "license": license_note,
}
json.dump(manifest, open("manifest.json", "w"), indent=1, ensure_ascii=False)
EOF
echo "OK: $NAME ($(du -sh . | cut -f1))"
