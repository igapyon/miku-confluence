---
purpose: ai-agent-decisions
read_when:
  - before_starting_work
  - when_making_decision
  - when_looping_or_repeating_work
update_when:
  - important_decision_is_made
  - option_is_rejected
  - work_is_deferred
---

# Decisions

This file records important decisions for the AI agent.
Read this before making or revisiting decisions, especially when the work seems to loop.

## 2026-08-03: 10 main applicationとして開始する

理由:
製品の意味をTypeScript / Node.jsのProduct Coreに置き、CLIを薄いentrypoint、Confluence REST API v2をadapterとして分離するため。

影響:
Jira、Web App、Agent Skills、MCPは初期リポジトリの実装範囲に含めない。必要になった場合は下流層または別プロジェクトとして判断する。

## 2026-08-03: read-only MVPを最初の実装マイルストーンにする

理由:
認証、HTTPエラー、カーソルページング、JSON出力契約を、リモート状態を変更せずに先に安定させられるため。

影響:
read-onlyの最初の縦切りとして `page.export-subtree` を実装する。その内部で認証、HTTP、page取得、cursor paginationを安定させた後、`space.list/get` と `page.list/get`を同じ操作カタログへ公開する。`page.create/update` は次段階、`page.delete` は独立した安全ゲートを設計した後に実装する。

## 2026-08-03: 操作カタログとJSON envelopeを公開境界にする

理由:
人間、スクリプト、AI agent、将来のadapterが同じ操作名、入力schema、結果、diagnosticsを利用できるため。

影響:
CLIは `operations list`、`operations describe <operation>`、`call <operation> --input <file>` を基本形とし、stdoutを安定したJSON専用にする。進捗や秘匿済み通信情報はstderrへ出す。

## 2026-08-03: 認証情報と書込み権限を実行環境で管理する

理由:
APIトークンやメールアドレスをソース、生成物、ログへ混入させず、意図しない書込みを防ぐため。

影響:
初期ローカルCLIは環境変数によるメールアドレスとAPIトークンを用いる。既定はread-onlyとし、書込みはdry-runと明示的な権限許可を要求する。公開配布前にはOAuth 2.0 (3LO)を再評価する。

## 2026-08-03: 初期の姉妹参照を2種類に分ける

理由:
同層のmiku-soft構造と、ネットワークAPI CLIの安全設計の両方を確認するため。

影響:
`../miku-readfile` をcore/CLI/diagnostics/bundle構造の参照、`../backlog-api` を操作カタログ、dry-run、権限、秘匿済みverbose出力の参照として利用する。どちらも丸ごとコピーしない。

## 2026-08-03: API v2 snapshot exportを最初の縦切りにする

理由:
Markdown変換より先にAPIレスポンスとstorage本文を情報を落とさず保存すれば、ネットワーク取得と表現変換を分離し、変換未対応要素があっても再取得なしで改善できるため。

影響:
最初の利用可能なWorkflowはIssue #4の `page.export-subtree` とする。その前にWorkflowが利用する最小のAPI v2忠実操作を公開する。Issue #2のMarkdown変換はsnapshotを入力とし、Confluence APIへ直接アクセスしない。

## 2026-08-03: snapshotの物理pathとページ階層を分離する

理由:
title変更やページ移動で大量のdirectory renameを発生させず、pageの同一性と現在の親子関係を別々に表現するため。

影響:
page artifactは `pages/<pageId>/` に保存し、親子関係、depth、表示順は `tree.json` に記録する。attachmentもattachment ID主体で保存し、元filenameはmetadataとして保持する。

## 2026-08-03: subtree走査には非deprecatedのdirect-childrenを使う

理由:
Confluence REST API v2の `GET /pages/{id}/children` はdeprecatedであり、新規実装の基盤にできないため。

影響:
`GET /pages/{id}/direct-children` をcursor paginationし、pageからpageへ続く親子関係を再帰する。非page contentは黙って捨てずdiagnosticsへ記録する。

## 2026-08-03: CLI本体をこのリポジトリの製品境界にする

理由:
CLIとAgent SkillやMCPでは配布、実行権限、prompt、安全性、更新周期が異なるため。

影響:
このPLANにはCLI、Product Core、Confluence REST API v2 Adapter、Workflow、runtime、bundleを含める。`miku-confluence-skills`、Agent Skill、MCPは別途設計し、このリポジトリの初期実装へ含めない。

## 2026-08-03: API v2忠実層とWorkflow層を分離する

理由:
Confluence APIの意味を予測可能に保ちながら、subtree exportのような複数requestとfilesystemを伴う利便機能を追加するため。

影響:
`api.v2.<operationId>` は公式OpenAPIのpath、query、body、responseを1 requestで忠実に公開する。`page.export-subtree` は忠実操作だけを合成し、具象endpointを直接組み立てない。list operationは1 cursor pageだけを返し、全件取得は呼出し側またはWorkflowのbounded iteratorが担当する。

## 2026-08-03: OpenAPI生成物へreviewed policy overlayを重ねる

理由:
schemaとoperation metadataは公式仕様から追跡可能にしつつ、deprecated、experimental、app-only、書込み・削除などを無審査で実行可能にしないため。

影響:
OpenAPI由来metadataと手書きの実行policyを分離する。policyのないoperationは実行可能なcatalogへ登録せず、各operationにcoverage状態、mutation分類、許可、header allowlist、安全上限を要求する。

## 2026-08-03: snapshot v1はrootを必ず含み、既存出力を置換しない

理由:
選択したrootを含まないsubtree exportは意味と完全性判定が曖昧になり、既存pathの再利用は誤削除や旧artifact混在の危険を生むため。

影響:
`page.export-subtree` はrootを常に含み、v1に `includeRoot` optionを設けない。`includeAttachments` の既定値はfalseとする。出力pathは空directoryを含めて存在したら拒否し、再exportでは新しい出力先を指定する。

## 2026-08-03: snapshotへ解決後のscopeとlimitsを記録する

理由:
最小入力で既定値を省略しても、どの範囲と安全上限でexportされたかをartifact単体で再現・監査できるようにするため。

影響:
入力fixtureは必須値だけを含められるが、`export.json` は `maxDepth`、attachment有無、全resource limit、timeoutを実効値で必ず記録する。

## 2026-08-03: catalog discoveryとoperation実行可否を分離する

理由:
Phase 1でOpenAPI mappingとpolicyを確認できるようにしつつ、executor testが完了していないoperationを呼出し可能にしないため。

影響:
`operations list/describe` はreview済みの `planned`、`implemented`、`excluded` entryを表示する。`call` は `implemented` だけを許可し、既知だが未実装のoperationはcredentialやnetworkへ触れる前に `OPERATION_NOT_IMPLEMENTED` で拒否する。

## 2026-08-03: Phase 1はcatalog-only CLIとして完結させる

理由:
OpenAPI追跡、policy review、CLI stream契約を実API認証やnetwork transportから独立して検証でき、未実装endpointを誤って呼び出す余地をなくせるため。

影響:
Phase 1では `--help`、`--version`、`operations list`、`operations describe` とplanned operationの安全な拒否だけを実装する。API v2 executor、credential読込み、HTTP request、snapshot filesystem書込みはPhase 2以降まで入れない。

## 2026-08-03: API responseはlossless JSONで扱う

理由:
Confluence OpenAPIにはJavaScriptの安全な整数範囲を超え得る `int64` があり、通常の `JSON.parse` と `JSON.stringify` だけでは未知フィールド内の数値表現を壊し得るため。

影響:
`lossless-json` をruntime dependencyとして採用し、API responseのparseとCLI JSON出力に使う。catalogやdiagnosticsを含むenvelopeも同じserializerを通す。API responseはlocal DTOへ投影しない。

## 2026-08-03: transportはinjected fetchを必須にする

理由:
実テナントのcredentialやnetworkへ通常testが触れず、request構築・timeout・header・エラー処理を完全にfake transportで検証できるため。

影響:
adapter executorはfetch実装を引数で受ける。productionのCLI wiringはPhase 3で `globalThis.fetch` を明示注入する。normal redirectはmanual、retryはなしとし、environment permissionをadapterでも再検査する。

## 2026-08-03: API faithful callとcursor iterationを分離する

理由:
一つの公式operationを一つのHTTP requestとして予測可能に保ちつつ、subtree exportだけが必要とする複数cursor pageの走査へ安全上限、origin検査、collection path検査、cycle検出を集中させるため。

影響:
初期4 API v2 operationはPhase 3で `implemented` とし、CLI `call` は各invocationで一度だけrequestする。`collectCursorPages` はWorkflow専用のinjected iteratorであり、API faithful callに全件取得を隠蔽しない。

## 2026-08-03: Phase 4はpage-only snapshotを先に確定する

理由:
page metadata、storage本文、page-to-page階層の取得・保存・完全性をattachment downloadより独立して検証し、出力契約を小さく確定するため。

影響:
`page.export-subtree` は公開API operation port経由でbreadth-firstにpageを取得し、`pages/<pageId>/`、`tree.json`、`export.json` をstagingからatomicに確定する。`includeAttachments: true` はPhase 5まで明示的に拒否し、成功したpage-only exportをattachment未取得のために不完全とは扱わない。

## 2026-08-04: attachment download linkはsnapshotへ保存しない

理由:
Confluence attachment downloadでは短命な署名付きqueryを含むredirect URLが返り得るため、snapshotやdiagnosticsに残すとcredential相当の情報を持ち出す危険があるため。

影響:
添付metadataのknown download-link fieldsは固定文字列へredactする。初回linkはConfluence originだけを許可し、cross-origin redirectはcredentialなしで最大5回までfollowする。binaryはmemoryへ全量展開せず、attachment directory内のtemporary fileへstreamしてhash・byte上限を検査する。

## 2026-08-04: 配布検査はbundle・runtime・package manifestを分ける

理由:
CLI bundle、import用runtime、npm packageでは失敗様式が異なり、catalogだけのbundle smokeではAPI・Workflow contractやpackageの不要ファイル混入を検出できないため。

影響:
bundleはAPI faithful operationとWorkflowのcredential不要dry-runで確認する。runtimeはESM importとWorkflow dry-runで確認する。packageはJSON manifestを検査し、source archiveはcommitted `HEAD`からignored work areaに生成する。

## Harness Operations Decisions

- まだありません。
