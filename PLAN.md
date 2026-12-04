# mecab WASM — ブラウザ上形態素解析 Web API 計画

日付: 2026-02-05 / 決定: 辞書=unidic-lite(差し替え可能設計)、API 形=Service Worker HTTP + demo ページ

## 前提(検証済み)
- libmecab の辞書 I/O は `Mmap<char>` 経由(`third_party/mecab-0.996/src/dictionary.h:80`)、
  `HAVE_MMAP` 未定義時 read() フォールバック(`src/mmap.h:163`)→ MEMFS 上でそのまま動く
- rcfile/dicdir は実行時パラメータ(`src/utils.cpp:293-382`, `src/param.cpp`)→ `-r`/`-dicdir` で差し替え可能
- 推論本体(viterbi)はシングルスレッド。pthread は学習ツールのみ
- iconv は `HAVE_ICONV` ガード付き。UTF-8 は `ucstable.h` の自前テーブルで処理
- upstream ソースの**改変は不要**: config.h とビルドスクリプトのみ自作

## リポジトリ構成
```
third_party/mecab-0.996/   # upstream 無改変(vendored、sha256 記録)
third_party/CHECKSUMS      # 取得元 URL・sha256・取得日
dictionaries/unidic-lite/  # コンパイル済み dicdir + manifest.json
build/build-wasm.sh        # em++ 直接ビルド(autotools 経由しない)
src/js/                    # wrapper: createMeCab/parse/parseNBest/toTSV
sw/                        # sw.js + parse worker
demo/                      # サンプルページ
bench/ tests-wasm/         # 検証
dist/                      # ビルド済み wasm(emsdk 無しで demo 動作)
```

## ステップ

### 1. アップストリーム取得(vendoring)
- `https://sourceforge.net/projects/mecab/files/mecab/0.996/mecab-0.996.tar.gz` を取得
  (公式導線 https://taku910.github.io/mecab/ から再確認のこと)
- sha256 計算 → `third_party/CHECKSUMS` に記録。展開は `third_party/mecab-0.996/`
- **upstream ファイルは無改変**(将来のバージョン差替えは ①vendor コミットのみ差し替え)
- ライセンス: BSD(libmecab)/GPL 系(CLI)。WASM 版はライブラリ部のみ → BSD 表記を README に。
  辞書ライセンス(unidic/IPA)も併記
- 非公式 git ミラーは履歴保証なしで不可採

### 2. unidic-lite 取得
- `pip download unidic-lite` → wheel 同梱の dicdir(char.bin, dicrc, left-id.def, right-id.def,
  matrix.bin, pos-id.def, unk.dic, sysdic.dic)を `dictionaries/unidic-lite/` へ
- manifest.json(ファイルリスト+charset+version)を生成
- **charset 分岐(重要)**: dicrc の `charset=` を確認。euc-jp なら step 4 のネイティブ
  `mecab-dict-index`(unidic-lite 同梱 CSV ソース)で UTF-8 dicdir を再コンパイル。
  分岐は manifest の charset フィールドで吸収(=辞書差替え設計そのもの)

### 3. リポジトリ骨格(上記構成をコミット)

### 4. ネイティブ mecab ビルド(検証基準専用)
- `third_party/mecab-0.996` で `./configure && make`。生成物は .gitignore
- 用途: T2 の出力一致 harness、step 2 の辞書再コンパイル

### 5. WASM ビルド(build/build-wasm.sh)
- コンパイル対象(third_party/mecab-0.996/src/ から): libmecab, tagger, viterbi, tokenizer,
  dictionary, connector, char_property, context_id, feature_index, string_buffer, utils,
  param, writer, nbest_generator
- 除外: learner*/lbfgs、CLI(mecab*.cpp)、swig
- 自作 config.h: HAVE_MMAP/HAVE_ICONV 未定義(read() フォールバック確定発火)
- em++ フラグ: -O2 -s MODULARIZE=1 -s EXPORT_ES6=1 -s ENVIRONMENT=web,worker
  -s FORCE_FILESYSTEM=1 -s ALLOW_MEMORY_GROWTH=1
  EXPORTED_FUNCTIONS: _mecab_new0,_mecab_do,_mecab_sparse_tostr,_mecab_nbest_sparse_tostr,
  _mecab_destroy,_free,_malloc
- --embed-file 不使用(辞書は実行時 fetch = 差し替え可能)

### 6. wrapper(src/js/)
- createMeCab({dicUrl, dicName}):
  manifest fetch → 名前検証([A-Za-z0-9._/-] ホワイトリスト)→ MEMFS 全件展開(進捗 callback)
  → 全件確認後に mecab_new0("-r /mecabrc -dic-charset utf-8 -dicdir=/dic/<name>")
- parse(text) / parseNBest(text, n) / toTSV()(ネイティブ互換、mecab_sparse_tostr の露出)
- エラー契約: {code, message, available_dicts?, retryable}
  - 辞書名不正 → 使用可能辞書一覧
  - 未初期化 parse → "not initialized"

### 7. Service Worker + parse worker(sw/)
- POST /api/parse {text, dic?, n?} → JSON / GET /api/dicts → 一覧
- text 上限 10KB(超過 413)、空 → 0 件
- インスタンスは専用 worker が保持(SW の lifecycle では持てない)。worker 内 FIFO 直列
- worker abort → SW は 1 回だけ再 spawn+再送、継続失敗 503 {error:"worker_unavailable"}
- Cache Storage キー = wasm + 辞書 version + manifest ハッシュ

### 8. demo ページ(demo/)
- 4 状態: loading(辞書ダウンロード進捗%+サイズ+aria-live=polite)/empty(helper)/
  error(retry ボタン+原因一文、http 環境は「localhost で開く」警告)/success(件数+ms)
- 結果テーブル: 主 5 列(表層/品詞/品詞子類/活用形/読み)+行展開で feature 全文
  (unidic-lite 15 列を mobile で出さない)
- 初画面に「辞書 ~30MB・一度のみ DL、次回から即座」
- a11y: label 紐付き textarea、キーボードのみで通し、ボタン 44px
- 辞書セレクトボックス(unidic-lite のみ、拡張余地)

### 9. 検証(受理済み全項目)
- T2 (P1): **ネイティブ⇄wasm 100 文出力一致 harness**(未知語含む。移行の品質証跡の中心)
- node スモーク: parse 1 文 + RSS 記録(辞書込みメモリ実測 → README 記載)
- bench: 100 文 p50/p95。予算: 1KB 文本 p50 ≤100ms、初回ロード ≤60s、2回目 ≤5s
- E2E: 413(長文)/空/worker 復旧/不正辞書名(一覧表示)/不正名 manifest(単体)
- README なぞり TTHW <5 分実測(事前ビルド dist/ 前提、emsdk 不要)

### 10. git 運用(コミット順)
①upstream vendor(sha256 記録)→ ②辞書+manifest → ③build → ④wrapper → ⑤sw/worker
→ ⑥demo → ⑦tests/bench → ⑧README

### 11. 延期(TODOS)
npm 公開・CI(emscripten)・サーバー版(Node バインディング)・多辞書 UI・
SharedArrayBuffer ワーカープール・NEologd・CSV エクスポート・DESIGN.md

## 受理済み義務(レビュー由来)
- NBest 露出 / MEMFS 名前ホワイトリスト / worker 復旧+503 / 入力長上限 413 /
  manifest 全件確認まで mecab_new0 を呼ばない / parse 時間 console log /
  4 状態 UI+5 列表+a11y / エラー契約 / dist 事前ビルド同梱 / README TTHW /
  一致 harness+bench+RSS 記録

## レビューカバレッジ記録
/autoplan degraded mode で実行: Codex 未インストール、サブエージェント機構なし、
plan mode により書き込み系ツール不可 → 全フェーズ in-host native のみ [single-reviewer mode]。
Consensus 宣言なし。テスト計画・CEO プラン・tasks JSONL は本文に not persisted。

## Waves: GitHub Pages デプロイ(2026-12-05、autoplan 承認済み)

- 決定 D1=A: **既定辞書=ipadic**(PyPI ipadic-py 1.0.0、UTF-8 コンパイル済み
  IPA 2.7.0-20070801、~52MB・単一ファイル最大 49MB)。SourceForge の tarball は
  辞書**ソース(CSV)**で二进制 dicdir ではないことが実測で判明 → PyPI に変更
  (sha256 ピン+sys.dic ヘッダ charset 検証)。unidic-lite(249MB)はローカル限定。
- 実装: sw.js の BASE_PATH/abs() 化+cache v3 / demo 相対化 / fetch.sh ipadic+
  MECAB_DIC / e2e ルート+site(/mecab-wasm/)2 モード / build/site.sh(jq フィルタ、
  100MB ガード名指し、ルートリダイレクト、.nojekyll) / deploy.yml+ci.yml。
- 検証済み(ローカル): run-all green×2 モード、ipadic parity 100/100、
  偽 sha で fetch exit≠0、site.sh ガード exit≠0+パス名指し。
- 残作業(ユーザー): GitHub リポジトリ公開+Pages Source=GitHub Actions 設定 →
  push でデプロイ → https://knok.github.io/mecab-wasm/demo/ 実機確認。
- 延期項目は `TODOS.md`(Release 配信=案B、npm、多辞書 UI、TTHW 計装、cache 自動化)。
