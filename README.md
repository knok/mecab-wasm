# mecab-wasm — ブラウザで動く MeCab + 差し替え可能辞書

MeCab 0.996 の libmecab をそのまま Emscripten で WASM ビルドし、辞書とともに
**Service Worker 経由のローカル web API** として提供するデモ+ライブラリ。
**サーバー不要・アップロードなし**で日本語形態素解析がブラウザ内で完結します。

- **公開デモ**: https://knok.github.io/mecab-wasm/demo/(push で自動デプロイ)
- ネイティブ mecab と **100文バイト一致**(tests-wasm/parity.mjs、ipadic/unidic-lite 両方)
- wasm 272KB / 解析 p50 <1ms / 初期化(辞書ロード)≈0.5〜1.9s(ローカル)
- 辞書は実行時 fetch で**差し替え可能**: 既定=ipadic(~13MB)、ローカル限定=unidic-lite(~250MB)
- upstream ソースは**無改変**(`third_party/mecab-0.996/`)

## 最速の使い方(TTHW < 5分、emsdk 不要)

```bash
./dictionaries/fetch.sh                 # 既定辞書 ipadic を取得+検証(~13MB)
python3 -m http.server 8000             # リポジトリルートで配信
# ブラウザで http://localhost:8000/demo/ を開く
```

初回は「辞書ダウンロード中… %」バーが出ます。次回からキャッシュで即座。
unidic-lite(250MB)は `./dictionaries/fetch.sh unidic-lite` でローカルのみ。

## GitHub Pages へデプロイ

1. リポジトリを GitHub に公開:
   - gh CLI がある場合: `gh repo create knok/mecab-wasm --public --source . --push`
   - ない場合: github.com でリポジトリ作成 →
     `git remote add origin git@github.com:knok/mecab-wasm.git && git push -u origin master`
2. Pages 有効化(Settings → Pages → Source: **GitHub Actions**、または gh で
   `gh api -X POST repos/knok/mecab-wasm/pages -f build_type=workflow`)。
3. master へ push → `deploy.yml` が ipadic を fetch → `build/site.sh` で `site/`
   組み立て(100MB ガード・index.json フィルタ付き)→ Pages 配信。
   https://knok.github.io/mecab-wasm/ でデモが開きます。

Pages は https なので secure context 制約がなく、**どのマシンからでも**使えます
(ローカル http 配信は localhost/127.0.0.1 限定)。

## web API(Service Worker が提供するローカルエンドポイント)

```
POST <base>/api/parse  {"text":"すもももももももものうち","dic":"ipadic","n":3?}
  -> {"result":"すもも\tスモモ\t..."}            # n 指定時: {"results":[...]}
  <- 400 bad_request / 413 input_too_long(10KB上限) /
     404 dict_not_found(+availableDicts) / 502 dict_fetch / 503 worker_unavailable
GET <base>/api/dicts -> {"dicts":[{"name":"ipadic","manifest":"dictionaries/ipadic/manifest.json"}, …]}
```

`dic` 省略時は `index.json` の**先頭エントリ**(=ipadic)が既定。
`<base>` はデプロイ基底(Pages では `/mecab-wasm`)。sw.js は自身の位置基準で
全 URL を解決するので、ルート配信でもサブパス配信でも同じコードで動きます。
**キャッシュキー規約**: `dist/` 再生成や辞書更新時は `sw.js` の
`STATIC_CACHE`/`DICT_CACHE` のバージョンを**同一コミットで上げる**(stale 供給防止;
bump 自動化は TODOS)。

## JS ライブラリとして使う

```js
import { createMeCab } from './src/js/index.js';
// manifestUrl は絶対 URL で渡すのが契約(相対は呼び出し元 location 基準で解決)。
const mecab = await createMeCab({ manifestUrl: new URL('/dictionaries/ipadic/manifest.json', location.href).href });
mecab.parse('すもももももももものうち');   // 標準 TSV 文字列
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

## 辞書の追加・差し替え(2階層)

| 階層 | 辞書 | 用途 |
|---|---|---|
| Pages 既定 | ipadic 2.7.0-20070801(ipadic-py、UTF-8 コンパイル済み、計~52MB・単一ファイル最大 49MB) | GitHub Pages 配信・CI |
| ローカル限定 | unidic-lite 2.1.2(~250MB、sys.dic 187MB > Pages 100MB/file 上限) | `fetch.sh unidic-lite` で自前配信/テスト |

`build/site.sh` は**取得済み辞書だけを** `site/` にコピーし、`index.json` を
jq でそれに一致するエントリのみに絞り込む(100MB 超ファイルを含む辞書は
警告してスキップ)。したがって Pages で 404 になる辞書が選択肢に出ることはない。

`manifest.json` = `{name, version, charset, format:"mecab-0.996", files:[{name,size,sha256}], totalBytes}`。
ファイル名は `[A-Za-z0-9._-]` のみ(`..`/`/` は wrapper が reject)。
`fetch.sh` は sys.dic ヘッダ(offset 40)の charset が `utf8` を検証し、
不一致なら fetch 自体を失敗させる。IPA 辞書(EUC-JP)等を追加する場合は
このヘッダ charset が効く点に注意。

## WASM を自前ビルドする場合(開発者向け)

```bash
git clone --depth 1 https://github.com/emscripten-core/emsdk.git ~/emsdk
(cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest)   # 検証: 7.0.1
./build/build-wasm.sh          # dist/mecab.js|.wasm + dist/mecab-classic.js を再生成
./build/bundle-sw.sh           # SW 用 classic バンドル dist/mecab-sw-bundle.js(bun)
```

## テスト・ベンチ(mark を実行すると全て green)

```bash
./tests-wasm/run-all.sh                # 全チェック(smoke/parity/contract/wrapper/E2E×2/bench)
# 個別:
node tests-wasm/parity.mjs             # ネイティブ mecab ⇄ wasm 100文一致(MECAB_DIC=ipadic|unidic-lite)
node tests-wasm/smoke-node.mjs         # parse+nbest+RSS
node tests-wasm/wrapper-errors.test.mjs # manifest 検証/不正名/ハッシュ/上限/destroy
PLAYWRIGHT_MODULE=<playwright> bun tests-wasm/browser-e2e.mjs
#   ^ ルート配信 E2E: SW登録→辞書DL進捗→解析→cache→nbest→413→reload
MECAB_E2E=site bun tests-wasm/browser-e2e.mjs
#   ^ /mecab-wasm/ サブパス(site.sh 出力)で Pages と同一条件: ルート→/demo/
#     リダイレクト、filtered api/dicts、サブパス SW scope/cache
node tests-wasm/api-contract.test.mjs  # /api/parse バリデーション(400/413境界)
node bench/parse-bench.mjs             # p50/p95+RSS   (実測: p50 <1ms, p95 0.2ms, max 2.1ms, RSS 559MB)
# parity のためにネイティブを一度ビルド:
(cd third_party/mecab-0.996 && mkdir -p build-native && cd build-native && \
 ../configure --disable-shared && make -C src mecab)
```

GitHub Actions(`ci.yml`)は emsdk 7.0.1 での再ビルド差分ガード、ipadic での
parity/テスト/E2E×2、**偽 sha256 で fetch.sh が失敗すること**(ピンの実効性)
を確認。CI は unidic-lite を取得しない(249MB、ローカル run-all のみ)。

## 注意・仕様決定

- **unidic-lite は 250MB**:「軽量」ではなく、ブラウザでは 50MB 転送+~550MB
  メモリ。Pages の 100MB/file 上限を超えるため**配信せずローカル限定**。
  既定の ipadic(~52MB)で mobile を含む一般ブラウザを狙う。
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
- 別のマシンから見る場合: ローカル http 配信は secure context 制約で
  localhost/127.0.0.1 のみ。LAN は SSH トンネル
  (`ssh -N -L 8000:localhost:8000 knok@192.168.33.50`)、**Pages なら https なので
  制約なし・どこからでも OK**。
- wrapper の既定 loader はルート配信想定(`/dist/mecab.js`)。サブパスでは
  呼び出し側(SW)が絶対 URL/moduleLoader を渡す(契約コメントは index.js)。
- `dist/` の wasm はコミット済み(emsdk 不要で demo を動かすための DX 決定)。

##ライセンス
- libmecab 部: BSD(`third_party/mecab-0.996/BSD`)。CLI 由来の GPL/LGPL は
  本 WASM ビルドには含まれない(学習・CLI ツールはビルド対象外)。
- 辞書: `dictionaries/unidic-lite/LICENSE.unidic`(UniDic)/ BSD /
  `dictionaries/ipadic/COPYING`(NAIST・ICOT 条件)。
- upstream 出典と sha256: `third_party/CHECKSUMS`(Debian .orig タールボール)。

##未実装(TODOS)
`TODOS.md` 参照: GitHub Release での辞書配信(案B)、npm 公開・semver、
多辞書切り替え UI、TTHW 自動計装、キャッシュキー自動化。
その他: サーバー版(Node バインディング)・SharedArrayBuffer ワーカープール・
NEologd・CSV エクスポート・DESIGN.md。
