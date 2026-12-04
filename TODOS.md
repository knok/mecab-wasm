# TODOS

autoplan (CEO/DX/Eng phases) で検討済み・明示延期した項目。

## Deliver dictionaries via GitHub Releases (案B)
- **What**: ipadic/unidic の辞書 tarball を GitHub Release asset で配信し、
  site.sh の Pages 配信から外す(manifest URL を Release/jsDelivr に向ける)。
- **Why**: Pages サイトサイズ(~1GB)と 100MB/file 上限に依存せず、unidic-lite も
  ホスト経由で選べるようにする。Pages 配信を 14MB 以下に保つ現在の設計の拡張。
- **Pros**: 辞書追加時に Pages 枠を消費しない; リリース単位で不変配布; CDN 併用可。
- **Cons**: URL 解決・origin 許可・cache 戦略が増える; 現 demo では ipadic だけで足りる。
- **Context**: D1 で ipadic=Pages 既定/unidic=ローカルに決定。Pages 公開後の需要次第。
  始める場所: dictionaries/fetch.sh のターゲット表 + sw.js の dict URL 解決(SCOPE 基準)。
- **Depends on**: Pages デプロイ完了(deploy.yml)。

## npm パッケージ化 + semver/changelog
- **What**: @knok/mecab-wasm として wrapper+dist を公開、version pin と CHANGELOG。
- **Why**: 「just an npm package」ユーザー向けの第二配送経路(dx review defer)。
- **Pros**: Node/browser 統合が容易; 更新通知が標準化。
- **Cons**: 辞書バンドルの扱い(dicdir 同梱 vs fetch)を設計するまで未完; 保守コスト。
- **Context**: dist/ はコミット済み。始める場所: package.json exports + files 定義。
- **Depends on**: 案B(辞書配信の分離)と相性が良い。

## 多辞書切り替え UI(demo)
- **What**: demo ページのドロップダウンで api/dicts の全辞書を選択・スワップ可能に。
- **Why**: 「dictionary swappable」目標の UI 側完成。現状は既定辞書のみ実体験。
- **Pros**: 辞書差し替えがデモで可視化; index.json は既に複数対応。
- **Cons**: 249MB 辞書の選択確認・進行表示・メモリ警告が必要; Pages では unidic 不可。
- **Context**: demo/app.js は api/dicts を既に取得表示中。始める場所: select 追加と
  SW の辞書再ロード(既存 engine を差し替え)。
- **Depends on**: 案B(大辞書を Pages で配信できる場合のみ意味がある)。

## TTHW 自動計装
- **What**: README クイックスタート手順の時間を CI で実測(5 分予算の機械検証)。
- **Why**: DX review で目標 TTHW<5 分を設定したが計装は defer。
- **Pros**: 回帰(辞書肥大・fetch 遅延)を数値で検出。
- **Cons**: ネット帯域に noisy; ローカル E2E で近似可能。
- **Context**: browser-e2e が cold/warm を既に実測中。始める場所: e2e の所要時間出力に
  budget アサート追加。
- **Depends on**: e2e サブパスモード(T3)。

## dist 再生成のキャッシュキー自動化
- **What**: STATIC_CACHE キーに dist の content hash を自動反映。
- **Why**: 現状は「再生成時に v を上げる」手動規約(sw.js:13-14)。
- **Pros**: stale wasm 供給事故を结构性に排除。
- **Cons**: ビルドステップ追加; 規約運用で当分の間足りる(eng review: over-engineering 判定)。
- **Context**: site.sh が hash を計算して sw.js に注入する形が最小。
- **Depends on**: site.sh 実装(T4)。
