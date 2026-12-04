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
[ demo page ] --POST /api/parse--> [ Service Worker ] --message--> [ parse worker ]
                                                                        | [mecab.wasm + MEMFS /dic/unidic-lite]
                                                                        | [Cache Storage: wasm/dict(version キー)]
[ src/js wrapper ] --- manifest 検証+ハッシュ確認+MEMFS 展開+mecab_new0 ---+
```

- **Service Worker は重ものを保持しない**(terminate で消える)→ MeCab
  インスタンスは専用 worker が所有。worker クラッシュは SW が 1 回だけ
  再 spawn+再送、以後 503。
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
./build/build-wasm.sh          # dist/mecab.js|.wasm を再生成(コミット済み)
```

## テスト・ベンチ(mark を実行すると全て green)

```bash
node tests-wasm/parity.mjs             # T2: ネイティブ mecab ⇄ wasm 100文一致
node tests-wasm/smoke-node.mjs         # parse+nbest+RSS
node tests-wasm/wrapper-errors.test.mjs # manifest 検証/不正名/ハッシュ/上限/destroy
node tests-wasm/worker-contract.test.mjs # worker E2E(HTTP配信+進捗+404+bad_request)
node tests-wasm/api-contract.test.mjs  # /api/parse バリデーション(400/413境界)
node bench/parse-bench.mjs             # p50/p95+RSS   (実測: p50 <1ms, p95 0.2ms, max 2.1ms, RSS 559MB)
# parity のためにネイティブを一度ビルド:
(cd third_party/mecab-0.996 && mkdir -p build-native && cd build-native && \
 ../configure --disable-shared && make -C src mecab)
```

ブラウザデモの手動 QA(localhost で): ①初回 parse 成功+進捗バー ②2回目が
高速 ③http で開くと環境エラー ④長文(>10KB)で 413 エラー ⑤キーボードのみで
全操作、結果行を Enter で展開。

## 注意・仕様決定

- **unidic-lite は 250MB**:「軽量」ではなく、ブラウザでは 50MB 転送+~550MB
  メモリ。desktop デモ前提。mobile は要検証(小型辞書 ipadic/uni-lite の
  小さい版は差し替え設計で対応可能)。
- `mecab_do` はこのバージョンでは **CLI の main**(int argc, argv)。parse の
  C API は `mecab_sparse_tostr2` / `mecab_nbest_sparse_tostr2`(0.996 の罠)。
- 入力長上限 10KB(wrapper+SW の両方で同名定数)。
- `dist/` の wasm はコミット済み(emsdk 不要で demo を動かすための DX 決定)。

##ライセンス
- libmecab 部: BSD(`third_party/mecab-0.996/BSD`)。CLI 由来の GPL/LGPL は
  本 WASM ビルドには含まれない(学習・CLI ツールはビルド対象外)。
- 辞書: `dictionaries/unidic-lite/LICENSE.unidic`(UniDic)/ BSD。
- upstream 出典と sha256: `third_party/CHECKSUMS`(Debian .orig タールボール)。

##未実装(TODOS)
npm 公開・CI・サーバー版(Node バインディング)・多辞書同時ロード UI・
SharedArrayBuffer ワーカープール・NEologd・CSV エクスポート・DESIGN.md。
