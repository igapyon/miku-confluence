---
purpose: implementation-plan
read_when:
  - before_starting_implementation
  - when_selecting_the_next_task
  - when_scope_or_dependency_order_is_unclear
update_when:
  - milestone_scope_changes
  - public_contract_changes
  - implementation_order_changes
---

# Implementation Plan

## 1. 最初の到達点

最初の利用可能な実装マイルストーンは、GitHub Issue #4 のread-only Workflow `page.export-subtree` とする。その前段として、Workflowが利用するConfluence REST API v2忠実操作を実装する。

指定したroot page自身とpage配下の子孫pageをConfluence Cloud REST API v2から取得し、page ID主体のローカルsnapshotとして保存する。Markdown変換はこのsnapshotを入力とする後続Issue #2で実装する。

```text
Atlassian公式OpenAPI
  -> API v2忠実層
      -> api.v2.getPageById
      -> api.v2.getPageDirectChildren
      -> api.v2.getPageAttachments
      -> api.v2.getAttachmentById
          -> Workflow層
              -> page.export-subtree (#4)
                  -> API v2 snapshot
                      -> storage-to-markdown (#2)
                          -> Markdown-to-Confluence (#3、書込み安全設計後)
```

この順序により、単一API call、複数callの合成、API準拠データの保存、表現変換を分離する。

## 2. 製品境界とこのマイルストーンの範囲

このリポジトリの製品範囲は `miku-confluence` CLI本体である。CLI、Product Core、Confluence REST API v2 Adapter、Workflow、import可能なruntime、bundleを含む。

`miku-confluence-skills`、Agent Skill固有のpromptとworkflow、MCP serverは別製品・別レイヤーとして扱う。将来それらがruntimeまたはCLIを利用できるよう、機械可読な公開契約は用意するが、このPLANでは実装しない。

### 実装する

- TypeScript / Node.js CLIとimport可能なProduct Coreの最小基盤
- 公式OpenAPIに追跡可能なAPI v2操作カタログ、入力検証、JSON result envelope、diagnostics、終了コード
- API v2忠実操作と、それらを合成するWorkflow操作の分離
- 環境変数からのConfluence Cloud接続設定とBasic認証
- REST API v2 HTTP transport、cursor pagination、エラー正規化、秘匿化
- page取得、pageのdirect children取得、page attachments取得
- root pageを含むpage subtreeの決定的な走査
- page ID、attachment ID主体のsnapshot生成
- storage本文の無加工抽出
- 安全上限、部分失敗、完全性、上書き防止
- fixture、fake HTTP server、golden snapshotによる自動テスト
- CLI bundle、runtime bundle、source archiveへ進めるためのbuild基盤

### 実装しない

- storage形式とMarkdownの相互変換
- Confluenceへのcreate、update、delete
- Jira、MCP、Agent Skill、Web UI
- CIから実テナントへ接続するテスト
- OAuth 2.0 (3LO)。公開配布前に再評価する

## 3. 固定する公開契約

### 二層の操作モデル

操作カタログは次の二種類を区別する。

- `api.v2.<operationId>`: 公式OpenAPIの1 operationを原則1 HTTP requestとして公開する忠実層
- product Workflow: 複数のAPI operation、pagination、filesystem操作を安全上限付きで合成する層

初期のAPI v2忠実操作は次とする。

- `api.v2.getPageById`
- `api.v2.getPageDirectChildren`
- `api.v2.getPageAttachments`
- `api.v2.getAttachmentById`

初期のWorkflow操作は `page.export-subtree` とする。API忠実操作の命名は公式`operationId`を保持し、Workflowはmiku-confluence固有の目的名を使用する。

### CLI形

```text
miku-confluence operations list
miku-confluence operations describe api.v2.getPageById
miku-confluence operations describe page.export-subtree
miku-confluence call api.v2.getPageById --input <file|->
miku-confluence call page.export-subtree --input <file|->
```

通常コマンドのstdoutはJSONだけにし、人間向け進捗と秘匿済みverbose情報はstderrへ出す。`--help` と `--version` だけplain textを許可する。

### API v2忠実操作の入力

OpenAPIのparameter locationを維持する。

```json
{
  "path": {
    "id": "123456789"
  },
  "query": {
    "body-format": "storage"
  }
}
```

- `path`、`query`、`body`を分離する
- property名、enum、default、required条件はOpenAPIを根拠にする
- query parameterのhyphenをcamelCaseへ独自変換しない
- OpenAPI上の`int64` IDは、JavaScriptでの精度喪失を避けるためdecimal stringとして受け付け、HTTP path/queryへ文字列のまま渡す
- 任意URL、任意method、未登録headerを直接指定するescape hatchは設けない

API v2忠実操作は常に1 request、list endpointは1 cursor pageだけを返す。自動paginationはAPI忠実層へ入れず、呼出し側が返されたnext cursorを指定するか、Workflow層のbounded iteratorが行う。

### API v2忠実操作の出力

```json
{
  "schemaVersion": 1,
  "operation": "api.v2.getPageById",
  "success": true,
  "api": {
    "version": "v2",
    "operationId": "getPageById",
    "method": "GET",
    "pathTemplate": "/pages/{id}"
  },
  "response": {
    "status": 200,
    "headers": {},
    "body": {}
  },
  "diagnostics": []
}
```

- `response.body`は未知フィールドを含めてAPI responseを投影せず保持する
- response headerは`Link`、`Retry-After`、request IDなど、契約で許可した安全な項目だけを返す
- Authorization、Cookie、credential、未審査headerを返さない
- HTTP errorもAtlassian responseを秘匿化したdiagnosticsとstatusへ写し、stdoutのJSON契約を崩さない

### `page.export-subtree` 入力

- `rootPageId`: 必須。JSON上も内部型もstringとし、JavaScript numberへ変換しない
- `outputDirectory`: 必須。既存pathは空directoryを含めて拒否する
- root pageは常に含め、v1では `includeRoot` optionを設けない
- `maxDepth`: rootを0とする非負整数。既定値100
- `includeAttachments`: 既定値 `false`
- `limits`: page数、attachment数、attachment単体byte数、総byte数、pagination回数

初期版では既存snapshotの自動削除・置換を実装しない。再exportは新しい出力先を指定する。

### Workflow result envelope

最低限、次の情報を機械可読に返す。

- `schemaVersion`
- `operation`
- `success`
- `result.outputDirectory`
- `result.rootPageId`
- `result.complete`
- `result.counts`
- `diagnostics`

完全なsnapshotは終了コード0、不完全または失敗は終了コード1、CLI/input不正は2、予期しないruntime障害は3とする。部分snapshotが生成された場合も、そのpath、件数、`complete: false`、原因を返す。

## 4. snapshot契約

```text
export/
├── export.json
├── tree.json
└── pages/
    └── <pageId>/
        ├── page.api-v2.json
        ├── body.storage.xml
        ├── diagnostics.json
        └── attachments/
            └── <attachmentId>/
                ├── attachment.api-v2.json
                ├── content.json
                └── content.<ext>
```

- page titleとattachment filenameをdirectory名に使わない
- page IDとattachment IDはsafeなstringとして検証してからpathへ使う
- `page.api-v2.json` は未知フィールドを削除せず、API v2レスポンスの構造と値を維持する
- `body.storage.xml` は `body.storage.value` をUTF-8でそのまま書き、整形・改行変換・XML正規化を行わない
- `tree.json` はpage ID、parent page ID、depth、`childPosition`、走査順を保持する
- 兄弟順は `childPosition`、同値の場合はpage IDで安定化する
- `export.json` はsnapshot schema、API version、root ID、取得条件、件数、完全性、diagnostics要約を保持する
- attachmentの元filenameとmedia typeはmetadataに保持し、binary pathには使用しない
- credential、Authorization header、API token、email addressを生成物へ保存しない

書込みは出力先と同じ親directory内の専用staging directoryで行い、manifestとdiagnosticsを最後に確定してからfinal directoryへ移す。安全上限や権限不足による回収可能な部分結果は `complete: false` として確定し、予期しない障害でmanifestを確定できない出力はfinal snapshotとして扱わない。

## 5. REST API v2対応

公式OpenAPIをAPI operation catalogのsource of truthとし、miku-confluence固有の安全policyを別のreviewed overlayとして重ねる。OpenAPIから認証・安全判断を無条件に自動生成しない。

| CLI operation | 公式operationId | REST API v2 |
| --- | --- | --- |
| `api.v2.getPageById` | `getPageById` | `GET /wiki/api/v2/pages/{id}` |
| `api.v2.getPageDirectChildren` | `getPageDirectChildren` | `GET /wiki/api/v2/pages/{id}/direct-children` |
| `api.v2.getPageAttachments` | `getPageAttachments` | `GET /wiki/api/v2/pages/{id}/attachments` |
| `api.v2.getAttachmentById` | `getAttachmentById` | `GET /wiki/api/v2/attachments/{id}` |
| Workflow内のbinary取得 | API responseのdownload link | same-origin download |
| pagination | 各list operation | `Link: ...; rel="next"` と `_links.next` |

`GET /pages/{id}/children` はdeprecatedのため新規実装では使用しない。初期のsubtree定義はpageからpageへ続く親子関係とし、`direct-children` が返す非page contentは黙って無視せずdiagnosticsへ記録する。

paginationのnext URLは、設定済みConfluence originと `/wiki/api/v2/` 配下であることを検証してから追跡する。循環したcursor、上限超過、不正なnext URLは停止して不完全snapshotとする。

### OpenAPI同期とpolicy overlay

明示的なmaintenance commandだけが公式OpenAPIを取得し、通常のbuild/testはnetworkへ接続しない。取得処理は次を記録する。

- source URL
- OpenAPI `info.version`
- 取得日時
- source SHA-256
- operation ID、method、path、tag、parameter schema、scope
- deprecated、experimentalなどのAtlassian extension

生成したoperation metadataとschemaはrepositoryへ固定し、通常buildで再生成しない。更新時には旧metadataとの差分をreviewし、新規・削除・変更されたoperationを明示する。

手書きpolicy overlayは各operationについて次を必須とする。

- `implemented`、`planned`、`excluded`のcoverage状態
- read、create、update、delete、destructiveの分類
- 必要なローカル許可とconfirmation
- header、response、verbose情報のallowlist
- deprecated、experimental、app-only operationの扱い
- pagination、request数、byte数などのclient safety limit

policyのないoperationはcatalogへ実行可能として公開しない。初期版でAPI v2全endpointを一括公開するのではなく、#4に必要なPage、Children、Attachmentのread-only operationから始め、同じ忠実層の規則でcoverageを拡張する。

参考:

- <https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/>
- <https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json>
- <https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-children/>
- <https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-attachment/>
- <https://developer.atlassian.com/cloud/confluence/rest/v2/intro/>
- <https://developer.atlassian.com/cloud/confluence/basic-auth-for-rest-apis/>

## 6. コード構成

```text
src/
├── cli.ts
├── runtime.ts
├── product.ts
├── generated/
│   └── confluence-v2-operations.ts
├── core/
│   ├── contracts.ts
│   ├── diagnostics.ts
│   ├── operation-catalog.ts
│   ├── operation-policy.ts
│   ├── run-operation.ts
│   ├── ports.ts
│   └── workflows/
│       └── export-subtree.ts
└── adapters/
    ├── confluence-v2/
    │   ├── access-context.ts
    │   ├── auth.ts
    │   ├── http-client.ts
    │   ├── pagination.ts
    │   └── execute-operation.ts
    └── filesystem/
        └── snapshot-writer.ts
scripts/
└── update-confluence-openapi.mjs
test/
├── fixtures/
├── unit/
└── integration/
```

- `cli.ts` はargv、stdin、stdout、stderr、終了コードだけを担当する
- `generated/` はOpenAPI由来のoperation metadataと入力schemaだけを持ち、手書きpolicyを持たない
- `core/operation-policy.ts` は人間がreviewした実行可否と安全分類を持つ
- `core/` はConfluenceやfilesystemの具象へ依存せず、portを注入できるようにする
- `confluence-v2/execute-operation.ts` は登録済みAPI operationのpath/query/bodyをHTTPへ忠実に写し、snapshot layoutを知らない
- `core/workflows/` は公開されたAPI忠実操作を合成し、具象HTTP endpointを直接組み立てない
- `snapshot-writer.ts` はAPI呼出しを知らず、安全なpathとatomic finalizationを担当する
- `runtime.ts` から操作カタログと `runOperation` を公開し、将来のadapterから再利用可能にする

基盤はNode.js 22以上、ESM、strict TypeScript、NodeNext、組込み`fetch`を基本とする。入力schemaは操作カタログと実行時検証から同じ定義を利用し、bundleはesbuild系の単一CLI artifactを想定する。

## 7. 実装フェーズ

### Phase 0: 契約を先に固定する

成果物:

- `docs/cli-contract.md`
- `docs/api-v2-operation-model.md`
- `docs/snapshot-format.md`
- `docs/confluence-rest-v2-mapping.md`
- `docs/security-and-auth.md`
- `docs/miku-soft-reference.md`
- `docs/schemas/*.schema.json`
- `test/fixtures/contracts/` の最小入力・envelope・snapshot fixture

完了ゲート:

- API忠実操作とWorkflow操作の命名、入力、出力、pagination責任が区別されている
- input、result envelope、diagnostic code、終了コード、snapshot schema、上限、完全性判定が文書だけで矛盾なく説明できる
- OpenAPI operation ID、endpoint、scope、deprecated/experimental状態、coverage、未知フィールド保持方針が対応表にある
- CLI本体と `miku-confluence-skills` / MCPの製品境界が明記されている

### Phase 1: repository、OpenAPI catalog、CLIの最小基盤

成果物:

- `package.json`、lockfile、`tsconfig.json`、test/build設定
- OpenAPI取得・正規化scriptと、固定された生成済みoperation metadata
- reviewed policy overlayとAPI coverage一覧
- `--help`、`--version`、`operations list/describe`
- operation catalog、schema、result envelope、diagnostics
- `workplace/.gitkeep`

完了ゲート:

- credentialなし・networkなしでmetadataコマンドが動く
- `operations describe api.v2.getPageById`から公式operation ID、method、path、parameter schema、scope、安全分類を確認できる
- policyのないoperationを実行可能として登録できない
- OpenAPI同期差分を検出するtestがある
- build、typecheck、unit testが通る
- stdoutにJSON以外が混入しない

### Phase 2: API v2忠実executor、認証、HTTP

成果物:

- HTTPS base URL検証
- email/API tokenの環境変数読込みとBasic auth header生成
- injected `fetch`を使うHTTP client
- OpenAPI metadataに基づくpath/query/bodyの検証とrequest構築
- timeout、HTTP status、Atlassian errorの正規化
- credentialを除外したaccess diagnostics
- safe response header allowlist

完了ゲート:

- fake HTTP serverだけで200、401、403、404、429、5xx、timeoutを再現できる
- Authorizationやtokenがstdout、stderr、error、fixture snapshotへ出ない
- path/query/bodyのparameter locationとencodingがOpenAPI契約どおりである
- 任意URL、任意method、未登録headerを入力から注入できない
- API response bodyの未知フィールドが削除されない

### Phase 3: 初期API v2忠実操作とpagination

成果物:

- `api.v2.getPageById`
- `api.v2.getPageDirectChildren`
- `api.v2.getPageAttachments`
- `api.v2.getAttachmentById`
- 1 cursor pageを返す忠実動作
- Workflowが利用する `Link` / `_links.next` cursor iteratorと安全上限

完了ゲート:

- 各operationのpath/query/default/required条件とresponse envelopeのconformance testが通る
- `getPageById`へ `body-format=storage`を渡してbodyを投影せず返せる
- 忠実操作は明示なしに次cursorを取得しない
- iteratorはnext URLのorigin/path逸脱、cursor循環、request上限を拒否する
- deprecated endpointへリクエストしないことをテストする

### Phase 4: attachmentなしのsubtree Workflowとsnapshot縦切り

成果物:

- API忠実操作を合成するbreadth-first traversal
- 重複ID・cycle検出、depth/page/request上限
- page ID、parent ID、depth、positionを持つ内部tree model
- filesystem snapshot writer
- `export.json`、`tree.json`、各pageのAPI JSON、storage XML、diagnostics
- staging、finalization、既存出力拒否
- CLI `page.export-subtree`

完了ゲート:

- rootから複数階層をfake server経由でexportするintegration testが通る
- rootのみ、子、孫、複数cursor、兄弟順、重複、cycleのテストが通る
- Workflowが具象endpointを直接組み立てず、API忠実操作だけを呼ぶ
- 非page childをdiagnosticsで追跡できる
- page title変更やpage移動で `pages/<pageId>/` pathが変わらず、`tree.json`だけが関係変更を表す
- storage XMLのwhitespaceと文字列がAPI responseの `body.storage.value` と一致する
- golden snapshotのpathと配列順が決定的である

### Phase 5: attachmentsと安全上限

成果物:

- pageごとのattachment metadata pagination
- same-origin download link検証とstreaming download
- ID主体のmetadata/binary保存
- page数、attachment数、単体byte、総byte、pagination回数の上限
- 部分失敗と `complete: false`

完了ゲート:

- filenameの重複、長大名、path traversal文字、拡張子なしを安全に処理できる
- binaryを全量memoryへ載せず、byte上限超過で停止できる
- 403、404、429、途中切断でも認証情報を残さず、不完全性を説明できる

### Phase 6: 配布準備と文書同期

成果物:

- CLI bundle、import可能なruntime bundle、source archive
- bundle smoke test、`npm pack --dry-run`相当の内容検証
- READMEの導入、環境変数、操作例、出力例、安全性、制限事項
- 実装済み、計画中、除外を区別したAPI v2 coverage表
- TODO、DECISIONS、HANDOFFの実装状態への同期

完了ゲート:

- clean checkoutからbuild/test/bundle/smokeを再現できる
- bundle実行とruntime importの双方が検証される
- API忠実操作とWorkflow操作の双方をbundleから実行できる
- secret候補を含む生成物検査が通る

## 8. テスト戦略

### unit

- OpenAPI operation metadataの正規化とpolicy coverage
- path/query/bodyのparameter location、default、enum、required検証
- API忠実response envelopeと未知フィールド保持
- input schemaとpage ID/path検証
- Basic auth生成と全diagnosticのredaction
- pagination next解析、same-origin制約、循環と上限
- traversal順序、depth、重複、cycle
- API JSON保持とstorage文字列抽出
- snapshot path、manifest、complete判定
- attachment filename/media typeから安全な拡張子を選ぶ処理

### integration

- in-process fake HTTP serverを利用し、実テナントへ接続しない
- 各初期API v2忠実操作のmethod、URL、query encoding、status、safe header、body
- list APIが既定で1 cursor pageだけを取得すること
- rootのみ、3階層、複数cursor、attachmentsありのgolden export
- 途中の403/404/429/5xx、timeout、download途中切断
- 既存出力、上限到達、非page child、未知APIフィールド
- CLI stdin/stdout/stderr/exit code

### optional live smoke

実テナントへのread-only smokeは通常testから分離し、利用者が明示的に実行した場合だけ環境変数から接続する。fixtureやlogへresponse本文と認証情報を保存しない。

## 9. #4完了後の順序

1. #2: snapshot fixtureだけを入力にstorage-to-Markdown変換を実装する
2. 公式OpenAPIと同じ忠実層の規則で、Space、Pageの残りのread-only operation coverageを拡張する
3. #3: Markdown-to-storageとcreate/updateをdry-run、WRITE許可、version競合防止付きで追加する
4. deleteは独立した破壊操作確認設計後に扱う
5. `miku-confluence-skills`、MCP、Jiraは別途設計し、このリポジトリのCLI実装へ含めない

## 10. 着手単位

Phase 0の契約文書、JSON Schema、最小fixture、Phase 1のpackage scaffold・固定OpenAPI metadata・reviewed policy overlay・metadata CLI、Phase 2のAPI v2忠実executor・環境変数設定・Basic認証・HTTP transport・エラー正規化、Phase 3の初期4 API v2 operationのCLI接続・call-level permission・dry-run・bounded cursor iterator、Phase 4のattachmentなし `page.export-subtree` BFS・page ID snapshot・staging writer、Phase 5のattachment metadata cursor・same-origin initial download・redirect credential分離・streaming byte上限・partial snapshot、Phase 6のCLI bundle／runtime import smoke／package manifest検査／committed HEAD source archive生成は作成済みである。次の実装作業はIssue #2のMarkdown変換である。merge後のread-only live smokeは利用者指定のroot page IDと出力先でのみ実行する。
