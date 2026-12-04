# mecab-wasm — ブラウザで動く MeCab + UniDic-lite

MeCab 0.996 の libmecab をそのまま Emscripten で WASM ビルドし、
UniDic-lite 辞書とともに **Service Worker 経由のローカル web API** として
提供するデモ+ライブラリ。**サーバー不要・アップロードなし**で
日本語形態素解析がブラウザ内で完結します。

- ネイティブ mecab と **100文バイト一致**(tests-wasm/parity.mjs)
- wasm 272KB / 解析 p50 <1ms / 初期化(辞書ロード)≈0.5s(ローカル)
- 辞書 unidic-lite: ダウンロード ~50MB(圧縮)、展開 ~250MB、実行時メモリ ~550MB
- upstream ソースは**無改変**(`third_party/mecab-0.996/`)

## 最速の使い方(TTHW < 5分、emsdk 不要)

```bash
./dictionaries/fetch.sh unidic-lite     # 辞書取得+検証(~250MB、初回のみ)
python3 -m http.server 8000             # リポジトリルートで配信
# ブラウザで http://localhost:8000/demo/ を開く
```

初回は「辞書ダウンロード中… %」バーが出ます。次回からキャッシュで即座。

## web API(Service Worker が提供するローカルエンドポイント)

```
POST /api/parse  {"text":"すもももももももものうち","dic":"unidic-lite","n":3?}
  -> {"result":"すもも\tスモモ\t..."}            # n 指定時: {"results":[...]}
  <- 400 bad_request / 413 input_too_long(10KB上限) /
     404 dict_not_found(+availableDicts) / 502 dict_fetch / 503 worker_unavailable
GET /api/dicts -> {"dicts":[{"name":"unidic-lite","manifest":"/dictionaries/unidic-lite/manifest.json"}]}
```

## JS ライブラリとして使う

```js
import { createMeCab } from './src/js/index.js';
const mecab = await createMeCab({ manifestUrl: '/dictionaries/unidic-lite/manifest.json' });
mecab.parse('すもももももももものうち');   // 標準 unidic TSV 文字列
mecab.parseLines('…');                      // [{surface, cols[]}]
mecab.parseNBest('…', 3);                   // N-Best 配列
mecab.destroy();
```

## アーキテクチャ

```
[ demo page ] --POST /api/parse--> [ Service Worker = 解析エンジン所有 ]
                                        | [mecab.wasm + MEMFS /dic/unidic-lite]
                                        | [Cache Storage: wasm/dict(version キー)]
[ src/js wrapper ] --- manifest 検証+ハッシュ確認+MEMFS 展開+mecab_new2 ---+
```

- **MeCab インスタンスは Service Worker が直接所有**(SW 自体が worker
  context)。Chromium は (a) SW 内での `new Worker()` 生成、(b) SW 登録の
  `type:'module'`、(c) SWGS での `import()` 実行、いずれも不可。そのため
  sw.js は classic script + `importScripts()` で IIFE バンドル
  (`dist/mecab-sw-bundle.js`, `build/bundle-sw.sh` が bun で生成)を読み込む。
- SW がブラウザに terminate されても、次回リクエスト時に Cache Storage から
  遅延再初期化(~0.5s)する。wasm アボート系のクラッシュは 1 回だけ
  再構築+再送、以後 503。
- 辞書は**ビルド時に同梱せず実行時 fetch**。差し替えは
  `dictionaries/<name>/manifest.json` を追加して `dictionaries/index.json`
  に登録するだけ(形式は下参照)。
- mecab 側の設定は `build/config.h` のみで吸収:
  `HAVE_MMAP` 未定義 → `Mmap<T>` が read() 経路に自動で落ちる(`src/mmap.h`)、
  `HAVE_ICONV` 未定義 → charset 透過(辞書ヘッダが `utf8` を自己申告、
  `tokenizer.cpp:116` がそれを使う)。autotools は WASM ビルドには使わない
  (libtool×emscripten の脆弱性)。upstream 側の `-std=c++03` が必要
  (darts.h が `register` keyword を使用)。

## 辞書の追加・差し替え

`manifest.json` = `{name, version, charset, format:"mecab-0.996", files:[{name,size,sha256}], totalBytes}`。
ファイル名は `[A-Za-z0-9._-]` のみ(`..`/`/` は wrapper が reject)。
IPA 辞書(EUC-JP)等を追加する場合は辞書バイナリの charset が辞書ヘッダで
決まる点に注意(unidic-lite の sys.dic ヘッダは `utf8` 確認済み)。

## WASM を自前ビルドする場合(開発者向け)

```bash
git clone --depth 1 https://github.com/emscripten-core/emsdk.git ~/emsdk
(cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest)   # 検証: 7.0.1
./build/build-wasm.sh          # dist/mecab.js|.wasm + dist/mecab-classic.js を再生成
./build/bundle-sw.sh           # SW 用 classic バンドル dist/mecab-sw-bundle.js(bun)
```

## テスト・ベンチ(mark を実行すると全て green)

```bash
node tests-wasm/parity.mjs             # T2: ネイティブ mecab ⇄ wasm 100文一致
node tests-wasm/smoke-node.mjs         # parse+nbest+RSS
node tests-wasm/wrapper-errors.test.mjs # manifest 検証/不正名/ハッシュ/上限/destroy
PLAYWRIGHT_MODULE=<playwright> bun tests-wasm/browser-e2e.mjs
#   ^ headless chromium で /demo/ 実操作: SW登録→辞書DL進捗→解析→cache→nbest→413→reload
node tests-wasm/api-contract.test.mjs  # /api/parse バリデーション(400/413境界)
node bench/parse-bench.mjs             # p50/p95+RSS   (実測: p50 <1ms, p95 0.2ms, max 2.1ms, RSS 559MB)
# parity のためにネイティブを一度ビルド:
(cd third_party/mecab-0.996 && mkdir -p build-native && cd build-native && \
 ../configure --disable-shared && make -C src mecab)
```

上記①〜⑤は headless chromium の browser-e2e.mjs が自動実行済み(2回目 parse
実測 15〜35ms、reload 後も SW インスタンス+Cache で即答)。

## 注意・仕様決定

- **unidic-lite は 250MB**:「軽量」ではなく、ブラウザでは 50MB 転送+~550MB
  メモリ。desktop デモ前提。mobile は要検証(小型辞書 ipadic/uni-lite の
  小さい版は差し替え設計で対応可能)。
- `mecab_do` はこのバージョンでは **CLI の main**(int argc, argv)。parse の
  C API は `mecab_sparse_tostr2` / `mecab_nbest_sparse_tostr2`(0.996 の罠)。
- 入力長上限 10KB(sw/api.js の単一実装、worker 経由で 400/413 に写像)。
- Service Worker は**ブラウザ実装の制約**が効く: SW 内 `new Worker()` 不可 /
  SW 登録 `type:'module'` 不可 / SWGS で `import()` 実行不可(`import()` の
  syntax 自体は classic で許可、実行時に throw)/ SW のスコープはスクリプト
  のディレクトリ以下のみ(sw.js はルートに置く必要がある)。
- classic script に `import.meta` と top-level await は書けない(bundler 経由
  で混入しやすい)。wrapper の既定 loader は `import()` を実行時 URL で
  呼ぶため bundler が静的解決できず、SW 側は moduleLoader 注入で回避。
- `new URL(rel, base)` の base は絶対 URL 必須(root-relative だと throw)。
- 別のマシンから見る場合: SW は secure context(http でも **localhost/
  127.0.0.1 のみ**許可)が必要。LAN 公開は SSH トンネルで:
  `ssh -N -L 8000:localhost:8000 knok@192.168.33.50` → putia 側で
  `http://localhost:8000/demo/`。
- `dist/` の wasm はコミット済み(emsdk 不要で demo を動かすための DX 決定)。

##ライセンス
- libmecab 部: BSD(`third_party/mecab-0.996/BSD`)。CLI 由来の GPL/LGPL は
  本 WASM ビルドには含まれない(学習・CLI ツールはビルド対象外)。
- 辞書: `dictionaries/unidic-lite/LICENSE.unidic`(UniDic)/ BSD。
- upstream 出典と sha256: `third_party/CHECKSUMS`(Debian .orig タールボール)。

##未実装(TODOS)
npm 公開・CI・サーバー版(Node バインディング)・多辞書同時ロード UI・
SharedArrayBuffer ワーカープール・NEologd・CSV エクスポート・DESIGN.md。
