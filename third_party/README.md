# third_party

- `mecab-0.996/` — vendored upstream MeCab 0.996, **unmodified**.
  Provenance & checksum: `CHECKSUMS`. Do not edit files here; all build
  integration lives outside this directory (build/, config for emscripten).
  Swapping upstream versions = replace this directory + update `CHECKSUMS`.

## Licensing
- MeCab: libmecab is BSD (see mecab-0.996/BSD); CLI tools are GPL/LGPL
  (GPL, LGPL). This project uses only the library portion -> BSD terms apply
  to the WASM build of libmecab.
- Dictionaries (unidic-lite / UniDic / IPA) have their own licenses; see
  dictionaries/*/LICENSE when added.
