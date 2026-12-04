#!/usr/bin/env bash
# Assemble the static GitHub Pages artifact in site/ (gitignored).
# Only dictionaries that were actually fetched (manifest.json present) are
# copied, and dictionaries/index.json is filtered down to exactly those —
# so the hosted demo can never offer a dictionary that would 404.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=site

[ -f dist/mecab.wasm ] || { echo "site.sh: dist/mecab.wasm missing — run ./build/build-wasm.sh first" >&2; exit 1; }
command -v jq >/dev/null || { echo "site.sh: jq is required (filters dictionaries/index.json)" >&2; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT/dictionaries"
cp -r demo dist src "$OUT/"
cp sw.js "$OUT/"
touch "$OUT/.nojekyll"

# Copy every fetched dictionary (a manifest.json marks it as fetched+verified).
# Dictionaries containing a file over the 100MB Pages limit (e.g. unidic-lite
# sys.dic 187MB) are SKIPPED for Pages with a warning — they stay local-only
# (fetch on localhost). A non-dictionary oversized file is a hard error below.
keep_json="[]"
for d in dictionaries/*/; do
  name=$(basename "$d")
  # manifest.json is tracked in git even when binaries are not fetched, so
  # also require the actual runtime dictionary (sys.dic) to be on disk.
  [ -f "$d/manifest.json" ] && [ -f "$d/sys.dic" ] || continue
  if find "$d" -type f -size +100M | grep -q .; then
    echo "site.sh: skipping '$name' for Pages (file over 100MB) — local-only dictionary" >&2
    continue
  fi
  cp -r "$d" "$OUT/dictionaries/$name"
  keep_json=$(jq --arg m "dictionaries/$name/manifest.json" '. += [$m]' <<<"$keep_json")
done
[ "$(jq 'length' <<<"$keep_json")" -ge 1 ] || { echo "site.sh: no fetched dictionaries — run ./dictionaries/fetch.sh ipadic first" >&2; exit 1; }

# index.json keeps only the copied dictionaries (single source of truth:
# what actually landed in site/), so api/dicts never lists a 404 entry.
jq --argjson keep "$keep_json" \
  '.dicts |= map(select(.manifest as $m | $keep | index($m)))' \
  dictionaries/index.json > "$OUT/dictionaries/index.json"

# Direct hits on the deployment root (https://…/mecab-wasm/) land on the demo.
cat > "$OUT/index.html" <<'HTML'
<!DOCTYPE html>
<meta charset="utf-8">
<title>mecab-wasm</title>
<meta http-equiv="refresh" content="0; url=demo/">
<a href="demo/">mecab-wasm demo</a>
HTML

# GitHub Pages hard limit: 100 MB per file. Name the offender and the limit.
if big=$(find "$OUT" -type f -size +100M -printf '  %p (%s bytes)\n'); [ -n "$big" ]; then
  {
    echo "site.sh: file(s) exceed the GitHub Pages 100MB per-file limit — remove them from the copy set (huge dictionaries must go through ./dictionaries/fetch.sh on localhost, not Pages):"
    printf '%s\n' "$big"
  } >&2
  exit 1
fi

echo "site/: $(jq '.dicts | map(.name) | join(", ")' "$OUT/dictionaries/index.json")"
echo "site.sh OK ($(du -sh "$OUT" | cut -f1))"
