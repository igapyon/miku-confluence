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

## 1. 現在位置と次の到達点

Phase 0–20で、GitHub Issue #4のread-only `page.export-subtree`、Issue #2の
offline `snapshot.export-markdown`、Confluence REST API v2のread-only忠実操作
20件を実装・検証した。API responseとStorage XMLを正本として保存し、Markdownは
派生ビューとして扱う基盤に加え、writable profile、構造同値性、update planの
規範契約、local-only `page.prepare-markdown-update`、guarded
`api.v2.updatePage`、reviewed `page.apply-markdown-update`、guarded child-page
create、および利用者指定tenantでのPhase 20 live update/create検証まで完成している。

Phase 21でStorage snapshotのimportを完了した。既存の
`page.export-subtree` snapshotをConfluence Storage形式の正本として再利用し、
対象root、target space、target parent、source IDからtarget IDへのmappingをimmutable
import planへ固定する。Markdownは確認用の派生形式に留め、importの入力正本にはしない。

```text
Confluence Storage XML X0（正本）
  -> API v2 snapshot
      -> Markdown M0（派生ビュー）
          -> 人間が編集したMarkdown Mw
              -> offline prepare
                  -> 候補Storage XML Xc
                  -> preview Markdown Mc
                  -> 差分・構造同値性・immutable plan digest
                      -> reviewed apply
                          -> version / X0 digest再検証
                          -> api.v2.updatePage
                          -> 再取得したStorage XML X1（新しい正本）
                          -> accepted Markdown Ma（検証用派生ビュー）

Storage snapshot S（page ID主体・Storage XML正本）
  -> snapshot.prepare-import
      -> source tree validation
      -> target parent/space固定
      -> source page ID -> planned target action mapping
      -> immutable import plan digest
          -> snapshot.apply-import
              -> topological one-page POST + re-read per source page
              -> source ID -> created target ID mapping
              -> accepted Storage XMLとpartial-attempt記録
```

API v2忠実層、Workflow層、filesystem artifact、表現変換は引き続き分離する。
read-only API coverageは全endpoint網羅を目的にせず、Phase 13のBlogpost label
relationとPhase 14のCustom Content基礎readで一区切りにする。likes、comments、
properties、versions、classificationなどは、具体的なWorkflow要件が出るまで拡張しない。

Storage XMLは常に正本であり、Markdown、候補Storage XML、PUT request bodyは
再取得後のStorage XMLに置き換わるまで正本ではない。deleteはこのロードマップに
含めない。

## 2. 製品境界と段階的な実装範囲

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
- writable Markdown/Storage subsetと構造同値性の規範契約
- credential不要のMarkdown update prepareとimmutable plan artifact
- reviewed permission、version/digest競合防止、再取得検証付きPage update
- update Workflow安定後のreviewed Page create
- complete Storage snapshotを対象space/parent配下へ再構成するreviewed import Workflow

### このロードマップでは実装しない

- Confluence pageのdelete、space delete、attachment delete
- arbitrary Storage XML merge、自動競合解消、write requestの自動retry
- Jira、MCP、Agent Skill、Web UI
- CIからテナント（接続先Confluenceサイト）へ接続するテスト
- OAuth 2.0 (3LO)。公開配布前に再評価する

## 3. 固定する公開契約

### 二層の操作モデル

操作カタログは次の二種類を区別する。

- `api.v2.<operationId>`: 公式OpenAPIの1 operationを原則1 HTTP requestとして公開する忠実層
- product Workflow: 複数のAPI operation、pagination、filesystem操作を安全上限付きで合成する層

実装済みのAPI v2忠実操作は次とする。

- `api.v2.getPageById`
- `api.v2.getPageDirectChildren`
- `api.v2.getPageAttachments`
- `api.v2.getAttachmentById`
- `api.v2.getPages`
- `api.v2.getPagesInSpace`
- `api.v2.getSpaces`
- `api.v2.getSpaceById`
- `api.v2.getLabels`
- `api.v2.getLabelPages`
- `api.v2.getPageLabels`
- `api.v2.getSpaceLabels`
- `api.v2.getAttachmentLabels`
- `api.v2.getLabelAttachments`
- `api.v2.getBlogPosts`
- `api.v2.getBlogPostById`
- `api.v2.getBlogPostLabels`
- `api.v2.getLabelBlogPosts`
- `api.v2.getCustomContentByType`
- `api.v2.getCustomContentById`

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
| `api.v2.getPages` | `getPages` | `GET /wiki/api/v2/pages` |
| `api.v2.getPagesInSpace` | `getPagesInSpace` | `GET /wiki/api/v2/spaces/{id}/pages` |
| `api.v2.getSpaces` | `getSpaces` | `GET /wiki/api/v2/spaces` |
| `api.v2.getSpaceById` | `getSpaceById` | `GET /wiki/api/v2/spaces/{id}` |
| `api.v2.getLabels` | `getLabels` | `GET /wiki/api/v2/labels` |
| `api.v2.getLabelPages` | `getLabelPages` | `GET /wiki/api/v2/labels/{id}/pages` |
| `api.v2.getPageLabels` | `getPageLabels` | `GET /wiki/api/v2/pages/{id}/labels` |
| `api.v2.getSpaceLabels` | `getSpaceLabels` | `GET /wiki/api/v2/spaces/{id}/labels` |
| `api.v2.getAttachmentLabels` | `getAttachmentLabels` | `GET /wiki/api/v2/attachments/{id}/labels` |
| `api.v2.getLabelAttachments` | `getLabelAttachments` | `GET /wiki/api/v2/labels/{id}/attachments` |
| `api.v2.getBlogPosts` | `getBlogPosts` | `GET /wiki/api/v2/blogposts` |
| `api.v2.getBlogPostById` | `getBlogPostById` | `GET /wiki/api/v2/blogposts/{id}` |
| `api.v2.getBlogPostLabels` | `getBlogPostLabels` | `GET /wiki/api/v2/blogposts/{id}/labels` |
| `api.v2.getLabelBlogPosts` | `getLabelBlogPosts` | `GET /wiki/api/v2/labels/{id}/blogposts` |
| `api.v2.getCustomContentByType` | `getCustomContentByType` | `GET /wiki/api/v2/custom-content` |
| `api.v2.getCustomContentById` | `getCustomContentById` | `GET /wiki/api/v2/custom-content/{id}` |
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

### Phase 7: offline snapshot-to-Markdown

成果物:

- completeなAPI v2 snapshotだけを入力にする `snapshot.export-markdown`
- page ID主体の `page.md` と機械可読sidecar
- snapshot treeに基づく人間用の決定的な階層 `index.md`
- supported storage XML要素のMarkdown変換
- 未対応macro・要素を明示fallbackとdiagnosticsへ残す処理
- attachment binaryのID主体copy

完了ゲート:

- network、環境変数、credentialに触れずに変換できる
- incomplete snapshotを拒否する
- storage XMLの未対応要素を黙って削除しない
- bundleとruntimeの双方からdry-runおよび変換を検証する

### Phase 8: Space/Pageの基礎read-only coverage

成果物:

- `api.v2.getSpaces` と `api.v2.getSpaceById`
- `api.v2.getPages` と `api.v2.getPagesInSpace`
- OpenAPI `int64` path IDおよびfilter配列をdecimal stringとして扱うschema override
- 各operationのone-request conformance、bundle dry-run、user-authorized read-only live smoke

完了ゲート:

- list operationがcursorを自動追跡せず一つのresponse pageだけを返す
- int64 filter配列をJavaScript numberへ変換せず、repeated query parameterとして送る
- 実装済み8操作がcatalogでexecutableとして公開される
- response本文やcredentialを保存・表示しないlive smokeが成功する

### Phase 9: Label discoveryとlabel-page read-only coverage

成果物:

- `api.v2.getLabels` と `api.v2.getLabelPages`
- `LabelSortOrder`のOpenAPI schema anomalyに対するreviewed schema override
- label IDおよびspace ID filterをdecimal stringとして扱うschema override
- 各operationのone-request conformance、bundle dry-run、user-authorized read-only live smoke

完了ゲート:

- `getLabels`はreadable labelを一cursor pageだけ返し、label IDを次のcaller inputとして公開する
- `getLabelPages`はlabel IDをpathへ安全にencodeし、optional `space-id` filterの上限100を検証する
- label/page listingのresponse cursorを自動追跡しない
- response本文やcredentialを保存・表示しないlive smokeが成功する

### Phase 10: Page/Space label relation read-only coverage

成果物:

- `api.v2.getPageLabels` と `api.v2.getSpaceLabels`
- source `sort` schema anomalyに対する共通の`LabelSortOrder` override
- page ID/space IDをdecimal stringとして扱うpath schema override
- 各operationのone-request conformance、bundle dry-run、user-authorized read-only live smoke

完了ゲート:

- PageとSpaceからそれぞれ一cursor pageのlabel relationを取得できる
- endpoint固有のprefix enumと共通のlabel sort enumを検証する
- label relationのresponse cursorを自動追跡しない
- response本文やcredentialを保存・表示しないlive smokeが成功する

### Phase 11: Attachment/Label relation read-only coverage

成果物:

- `api.v2.getAttachmentLabels` と `api.v2.getLabelAttachments`
- attachment labelのsource `sort` schema anomalyに対する`LabelSortOrder` override
- attachment ID/label IDをdecimal stringとして扱うpath schema override
- 各operationのone-request conformance、bundle dry-run、可能な範囲のuser-authorized read-only live smoke

完了ゲート:

- attachment metadataから得たattachment IDで一cursor pageのlabel relationを取得できる
- label IDで一cursor pageのattachment relationを取得できる
- attachment labelのprefixとsort、label attachmentの`AttachmentSortOrder`を検証する
- attachmentがない接続先サイトでもlabel attachment側をread-onlyで検証し、本文・ID・credentialを表示しない

### Phase 12: Blogpost list/get read-only coverage

成果物:

- `api.v2.getBlogPosts` と `api.v2.getBlogPostById`
- blogpost IDおよびspace ID filterをdecimal stringとして扱うschema override
- 各operationのone-request conformance、bundle dry-run、可能な範囲のuser-authorized read-only live smoke

完了ゲート:

- Blogpostを一cursor pageだけ横断列挙できる
- listで発見したblogpost IDを個別取得のpathへ安全に渡せる
- storage body formatを含むofficial query schemaを検証する
- blogpostがない接続先サイトでもlistをread-onlyで検証し、本文・ID・credentialを表示しない

### Phase 13: Blogpost label relationでread-only content coverageを閉じる

成果物:

- `api.v2.getBlogPostLabels`
- `api.v2.getLabelBlogPosts`
- Blogpost IDとlabel IDをdecimal stringとして扱うschema override
- `LabelSortOrder` anomalyのreviewed overrideとone-request conformance test

完了ゲート:

- BlogpostとLabelの双方向relationを一cursor pageずつ取得できる
- list cursorを自動追跡せず、本文・ID・credentialをlive smoke出力へ表示しない
- API忠実層へ追加するPage、Blogpost、Attachment、Labelの基礎read操作が揃う

### Phase 14: Custom Content基礎readとread-only拡張の終了

成果物:

- `api.v2.getCustomContentByType`
- `api.v2.getCustomContentById`
- `api.v2.getCustomContentByTypeInSpace`はglobal listの`space-id`で代替できるためdeferred
- custom content type、ID、body format、cursorのofficial schema mapping
- read-only coverage一覧とdeferred operation一覧

完了ゲート:

- type指定でCustom Contentを一cursor page取得し、ID主体で個別取得できる
- custom contentがない接続先サイトでもlistのHTTP契約をread-onlyで検証できる
- likes、comments、properties、versions、classification、残るrelation APIを
  「未実装」ではなく「具体的Workflow要件までdeferred」と文書化する
- Phase 15以降に必要なAPI以外のread-only endpoint追加を停止する

### Phase 15: Markdown/Storageの書込み可能subsetを規範化する

成果物:

- 書込み可能Markdown profileとStorage XML subsetのnormative contract
- paragraph、heading、inline emphasis/code、list、quote、code block、external link、
  simple tableの双方向mapping表
- macro、layout、task、mention、embedded content、複雑table、未知`ac:*`/`ri:*`の
  明示的な対象外規則
- normalized Markdown構造と構造同値性のversioned schema
- update plan、diagnostics、equivalence resultのJSON Schemaとfixture
- page title、internal page link、attachment referenceの初期方針決定

完了ゲート:

- supported inputの `Mw -> Xc -> Mc` が構造的に同値になる
- unsupportedまたはmixed Storage XMLはexport-onlyとしてfail closedになる
- no-op editをmaterial changeと誤認しない
- writable subset、正規化、artifact digestの契約が実装なしでも矛盾なく説明できる
- [Markdown-to-Storage Update Workflow Study](docs/markdown-to-storage-update-study.md)の
  open questionを初期実装に必要な範囲で解決する

### Phase 16: offline Markdown update prepare

Workflow名は `page.prepare-markdown-update` として固定した。

成果物:

- complete snapshotと人間編集済みMarkdownを入力にするcredential不要Workflow
- candidate Storage XML `Xc`、preview Markdown `Mc`、human-readable diff
- `Mw`対`Mc`のstructured equivalence result
- page ID、base version、base Storage XML digest、全apply入力digestを含むimmutable plan
- working Markdown `Mw`を変更・上書きしないatomic filesystem writer

完了ゲート:

- prepareは環境変数、credential、networkへ一切触れない
- input snapshotがincomplete、page不一致、digest不一致、unsupported subsetなら失敗する
- materialな`Mw`対`Mc`差分があるplanはapply-eligibleにならない
- 同じ入力からbyte-identicalなplan digestを再生成できる
- no-op editはremote update不要として明示される

実装結果:

- profile v1のMarkdown parser、normalized tree、Storage XML eligibility validatorと
  canonical rendererを追加した
- complete snapshotとregular working Markdownを検証し、stagingからatomicに
  `update-plan.json` と全artifactを出力する
- `update`、`no-op`、`blocked`を判定し、input digest mismatchは出力前に停止する
- CLI、runtime、catalogをcredential不要のlocal `READ` operationとして接続し、
  fake filesystemとfetch-canaryでnetwork非依存を検証する

### Phase 17: API v2忠実update操作と書込み安全基盤

成果物:

- request bodyを扱うOpenAPI generator、catalog schema、request builder
- `api.v2.updatePage` のreviewed policy overlay
- mutation class `update`、local permission `UPDATE`、明示confirmation、safe dry-run
- Authorizationやcandidate bodyをverboseへ漏らさないwrite diagnostics
- 400、401、403、404、409相当、429、5xx、timeout、応答不明のfake transport test

完了ゲート:

- policy未登録、`UPDATE`未許可、confirmation不足ではcredential解決前に停止する
- dry-runはmethod、sanitized path、body schema適合を示すがnetworkへ接続しない
- `api.v2.updatePage`は一requestだけを行い、再取得や自動retryを隠さない
- 接続先サイトへのPUTを行わずにCLI bundleとruntimeを検証できる

実装結果:

- generatorが`updatePage`の`application/json` request bodyをsource/effective schema
  として保持し、catalogとrequest builderが`body`入力を扱う
- reviewed `UPDATE` policyと`--confirm-destructive`を追加し、call permission、
  configured permission、confirmationをcredential解決より前に停止できるようにした
- dry-runはcandidate bodyを出力せず、`PUT`、sanitized path、content type、schema検証
  だけを返す
- PUTはinjected fake transportでだけ検証し、400、401、403、404、409、429、5xx、
  timeout、network failureで一request・no retryを固定した

### Phase 18: reviewed Markdown update apply

仮のWorkflow名は `page.apply-markdown-update` とし、Phase 16のplan contractと同時に固定する。

成果物:

- unchanged planと明示されたplan digestだけを受理するapply Workflow
- PUT直前のpage ID、current version、base Storage XML digest再検証
- next versionを指定したcomplete candidate Storage XML update
- PUT後のpage再取得、canonical Storage XML `X1`、Accepted Markdown `Ma`
- `Mw`、`Mc`、`Ma`のpostcondition comparisonとattempt record

完了ゲート:

- plan、artifact、page version、Storage XML digestのいずれかが変わればPUT前に停止する
- applyは`UPDATE` permissionとdigestに結び付いた明示承認を要求する
- PUTの自動retryと自動mergeを行わない
- PUT成功後も再取得とpostconditionが完了するまでsuccessにしない
- postcondition divergenceはartifactを保存してunresolvedとして終了する
- working Markdown `Mw`を上書きしない

実装結果:

- `page.apply-markdown-update` はexact plan digestと全artifact digestをcredential
  解決前に検証し、新しいattempt directoryのみへ結果をatomicに保存する
- `update`は内部precondition read、one PUT、postcondition readの順で最大3 requestを
  実行する。versionまたはbase Storage XML digestの差異ではPUT前に停止する
- successful PUT後はcanonical `X1`、accepted `Ma`、`Mw`/`Mc`/`Ma` comparison、
  attempt recordを保存する。差異または不確定な失敗はretry/mergeせず`unresolved`とする
- `no-op`はcredentialとnetworkを使わずrequest count 0で記録する。全検証はinjected
  fake transportだけで行い、接続先サイトへのPUTは実行しない

### Phase 19: Markdownからの新規Page作成

Phase 18の更新Workflowを基礎に、live createを行わずfake transportだけで着手する。

成果物:

- `api.v2.createPage` のreviewed policy overlay
- 仮Workflow `page.prepare-markdown-create` と `page.apply-markdown-create`
- space ID、parent page ID、title、candidate Storage XMLのimmutable create plan
- 作成後に割り当てられたpage ID、canonical Storage XML、Accepted Markdownの保存

完了ゲート:

- createもoffline prepareとreviewed applyを分離する
- `CREATE` permissionと明示承認を要求する
- parent、space、title、bodyをplan digestへ含め、apply時の差替えを拒否する
- 作成後の再取得結果を正本として保存する

実装結果:

- official `createPage` metadataをgeneratorへ追加し、`api.v2.createPage`を
  `CREATE`と`--confirm-destructive`を要求する一回だけのPOSTとして実装した
- `page.prepare-markdown-create`はspace ID、parent page ID、title、working Markdownを
  local-onlyのimmutable `create-plan.json`とcandidate Storage XMLへ固定する。root-level
  createは扱わず、titleに一致するH1を持つchild-page作成だけを対象とする
- `page.apply-markdown-create`はexact plan digestと全artifact digestをcredential解決前に
  検証し、一回だけPOSTしてから作成IDをStorage XMLで再取得する。accepted Storage/
  Markdownとpostconditionをattempt artifactへ保存する
- POST失敗、作成IDなし、再取得失敗、postcondition divergenceはretry/mergeせず
  `unresolved`とする。blocked planはrequest count 0で記録する。すべてのmutation検証は
  injected fake transportで実施し、接続先サイトへのPOSTは行わない

### Phase 20: 限定live write検証と配布準備

成果物:

- 利用者が明示した専用scratch pageだけを対象とするlive write runbook
- no-op、正常update、version競合、base digest競合、server normalizationの確認
- 必要なら専用spaceでのcreate smokeと作成artifactの記録
- README、CLI contract、security、operation mapping、troubleshootingの同期
- package/bundle/runtime/source archiveとsecret scanの最終検査

完了ゲート:

- 通常testとCIは引き続き接続先サイトへ接続しない
- live writeは対象page ID、plan digest、permission、approvalを実行前に表示する
- deleteを実行・公開しない
- build、test、CLI/runtime smoke、package manifest、OpenAPI checkが成功する
- Issue #3のMarkdown updateを利用者が文書だけで安全に再現できる

進行状況:

- `docs/live-write-runbook.md` に、指定scratch pageのno-op/one PUT、version conflict、
  server normalization確認、および指定space/parent配下のone POSTを分離した手順を追加した
- liveのbase Storage digest-only conflictは通常のConfluence version incrementと独立して
  再現できないため、同一versionでの防御分岐はfake transport testを正本とする。liveでは
  version conflictを一回だけ確認し、実際のexternal changeを上書きしない
- scratch-page updateは利用者指定後に完了した。live createは専用space/parent pageの
  明示指定待ちであり、指定前はrunbook、package、archive、secret scan以外の接続先操作を行わない

live update検証結果:

- 利用者指定scratch pageをroot-only・attachmentなしでexportし、complete snapshotから
  Markdownを生成した。no-op planのapplyはrequest count 0で成功した
- 一文だけを追加するeligible updateはprecondition GET、one PUT、postcondition GETの3 requestで
  成功し、accepted Storage/Markdownはcandidateおよびworking Markdownとbyte-identicalだった
- 同じbase versionのstale planを別attempt directoryで一回だけapplyすると、precondition GETの
  後に`VERSION_CONFLICT`でblockedとなり、PUTは発行されなかった
- base Storage digest-only conflictはinjected fake transportを正本とし、liveではversion
  conflictで停止を確認した

live create検証結果:

- 利用者指定scratch pageを親page、同ページのsnapshotから確認したspaceを作成先として、
  titleとminimal Markdownをimmutable create planへ固定した
- applyはone POSTとreturned page IDのStorage re-readの2 requestで`created`となり、
  accepted Storage/Markdownはcandidateおよびworking Markdownとbyte-identicalだった
- 作成されたchild pageは検証artifactとともに残している。deleteは実行しない

### Phase 21: Storage snapshot import / export round-trip（実装完了）

`page.export-subtree` と `snapshot.export-markdown` は既存のexport機能として維持し、
Phase 21ではAPI v2 responseと`body.storage.xml`を含むcomplete snapshotを再配置可能な
import sourceとして規範化する。Markdown exportは人間のreview用であり、Storage importを
Markdownの再解析に依存させない。

#### Phase 21で固定する入力と意味

`snapshot.prepare-import` の入力は次の形にする。

```json
{
  "snapshotDirectory": "workplace/export",
  "sourceRootPageId": "123",
  "targetSpaceId": "456",
  "targetParentPageId": "789",
  "outputDirectory": "workplace/import-plan"
}
```

- source snapshotは`complete: true`で、指定rootと全descendantのtree、page API JSON、
  current status、Storage XMLが揃っていなければ、planを出力せずdiagnostic failureとする
- source page ID、title、source parent、depth、traversal order、Storage XML digestを
  planへ固定する。タイトルやディレクトリ名からpage identityを推測しない
- import v1はcreate-onlyの子孫再構成とし、既存pageのupdate/sync、delete、rollbackは行わない
- target spaceと既存target parentは利用者が明示する。source root自体をtarget parentの
  childとして作り、その下をsource tree順に作成する。root-level createは扱わない
- snapshotにattachment artifact、unsupported/failed page、incomplete diagnosticsが
  ある場合は、planを出力せず拒否する。attachmentの作成・uploadはPhase 21の対象外
- Markdown、page title、source page IDの組合せからStorage XMLを再生成しない。各pageの
  `body.storage.xml`をcandidateの正本として、そのbyte digestをplanへ記録する

#### Phase 21のprepare artifact

新しいoutput directoryをatomicに作成し、次を保存する。

```text
<outputDirectory>/
├── snapshot-import-plan.json
└── artifacts/
    ├── source-manifest.json
    ├── tree.json
    ├── mapping.json
    ├── diagnostics.json
    └── pages/<sourcePageId>/
        ├── source.api-v2.json
        └── source.storage.xml
```

`mapping.json`はsource page IDごとのplanned action、planned parent source ID、target
parent relation、title、Storage digest、deterministic sequenceを持つ。target page IDは
create前には未確定であり、planへ推測値を書かない。plan digestはRFC 8785 canonical
JSONから算出し、artifact digestとOpenAPI source digestを含める。

#### Phase 21のapply contract

`snapshot.apply-import` は次を要求する。

- `--allow CREATE --confirm-destructive`
- exact `expectedPlanDigest`
- new `attemptDirectory`
- configured `CREATE` permission

eligible planに対して、mappingのtopological sequenceごとに以下を行う。

1. source pageのStorage candidate、title、target parent IDをplanから読み込む
2. `api.v2.createPage`を一回実行する
3. responseのcreated page IDをdecimal stringとして検証する
4. `api.v2.getPageById`をStorage representationで一回実行する
5. accepted Storage XML、source ID -> target ID mapping、postconditionを保存する

各POST/再取得は最大2 requestで、失敗・不確定応答・accepted Storage divergenceは
自動retryしない。後続pageは停止し、既に作成されたpageを自動削除・rollbackしない。
attemptは`partial`または`unresolved`として、成功済みmapping、request count、停止した
source pageのdiagnosticを保存する。apply再実行には新しいplan reviewと、利用者による
既存partial結果の確認を要求する。

#### 完了ゲート

- [x] complete page-only snapshotの3階層をfake transportで検証し、source ID -> target ID mappingがparent作成順に決定的である
- [x] attachment混在、複数root、plan/artifact tamperをPOST前に拒否する
- [x] 正常importは各pageのone POST + one GET、accepted Storage、mapping、postconditionを保存する
- [x] 中途失敗はretry・delete・rollbackせずpartial attemptを残す
- [x] dry-run、CLI、runtime、catalog、schema、security、import format docsを同期する
- [x] live importは行わない。通常test、CI、package smokeはfake transportだけを使う

#### Phase 22への引き継ぎ

Phase 22の最初の前提作業として、利用者が用意した接続先Confluenceサイトのpage
`229480`（2026-08-04時点でversion 7、page-only・attachmentなし）を、実データの
**read-only conformance sample** として扱う。このsampleをCIのlive入力にはせず、
取得済みのroot-only snapshotまたは秘匿情報を含まないreview fixtureを使う。

このpageには次のvariationが含まれることを確認済みである。

- heading 1–6、paragraph、bold、italic、strike、inline code、unordered/ordered list、
  external link、blockquote
- underline、subscript、superscript、task list
- font size、indent、left/center/right alignment、foreground/background color
- header/body table（`data-*`と`ac:local-id`を含む）
- `status`と`info`のstructured macro

Phase 22のcontent-fidelity計画は、次の順で進める。

1. frozen snapshotに対し、`page.export-subtree` がStorage XMLをbyte-preserveし、
   `snapshot.prepare-import` がpage/attachment referenceなしのraw Storageをそのまま
   digest-bound import planへ入れられることを確認する。live importは行わない。
2. `snapshot.export-markdown`の各要素を「Markdownへ忠実変換」「明示的Storage fallback」
   「表示属性を失う可能性がある」の三分類で、node/attribute名を含むdiagnosticとして
   記録する。現行でfont size、indent、alignment、foreground/background colorが警告なしに
   消える挙動を、黙認しない。
3. font size、indent、alignment、foreground/background colorについて、次の順で
   **救済可能性**を検討する。
   - 読み取り専用の派生Markdownでは、通常Markdownで表せない値をpage-ID主体の
     sidecar metadata、または明示的で編集不能なextension blockとして保持し、本文表示と
     元Storage属性の対応を失わないようにする。
   - `data-font-size`、`margin-left`、`text-align`、`color`、`background-color`を
     正規化した属性モデルへ写し、unsupported valueや複数styleの競合はraw Storage
     fallbackへ退避する。任意style文字列をそのままwrite可能なMarkdown構文として
     解釈しない。
   - Markdown front matterには、`mikuConfluence`予約namespaceでpage ID、space ID、
     source version、base Storage digest、profile/schema version、属性sidecarのpath/digest
     だけを持たせる。これは出自の表示、planのbase確認、競合検知に使い、作成先pageの
     identityとして再利用しない。
   - block単位の`local-id`、`ac:local-id`、`macro-id`、task UUID、presentation属性は
     front matterへ展開せず、page-ID主体のJSON sidecarへ保存する。sidecarはMarkdownの
     正規化AST node IDまたは明示extension blockをキーにして対応付け、本文編集によって
     対応付けが失効した場合はwriteをblockedにする。
   - opaqueなConfluence IDは「同じ値を送れば維持される」と仮定しない。read-only export
     ではbyte-preserveして記録し、write対象にする前にcreate/update後のStorage再取得で
     serverの受理・再生成・破棄の挙動を個別に検証する。
   - writable profileへ取り込む候補は、Markdown本文・sidecar属性・candidate Storageの
     三者から、元の意味を保つcanonical Storageを一意に再構成でき、既存の
     structural equivalenceとpostconditionで検証できるものに限定する。満たせない
     属性はread-only preservationに留める。
   - rescue対象ごとに、属性あり/なし、nested style、未知値、macro内、table cell内、
     server normalizationを含むfixtureを追加し、意図しない属性の消失を回帰テストで防ぐ。
4. tableは`ac:local-id`やlayout属性を持つ実例を基準に、派生Markdownへ単純tableとして
   変換してよい条件、raw fallbackを維持すべき条件、writable profileではblockedのままと
   する条件を分ける。macro、task、underline、sub/sup、presentation styleも同様に、
   support/fallback/blockedを明文化する。
5. supportを増やす場合も、Storage snapshotの正本性と未知attributeの保持を崩さない。
   write側は構造同値性、candidate Storage、postconditionを再定義できるものだけを追加し、
   それ以外はexport-only fallbackのままとする。

Phase 22.1（read-only preservation）は完了した。

- [x] page `229480`のroot-only snapshotをStorage byte-preserveで取得し、attachmentや
  page/attachment referenceなしのraw Storageを`snapshot.prepare-import`のplanへ入れられる
  ことを確認した。live importは行わない。
- [x] sanitized frozen fixtureを追加し、`snapshot.export-markdown`がpage出自の
  `mikuConfluence` front matter、sidecar digest、`page.attributes.json`を出力するようにした。
- [x] `local-id`、`ac:local-id`、`ac:macro-id`をsidecarへ保存し、font size、indent、
  alignment、foreground/background colorをsource-storage path付き
  `PRESENTATION_ATTRIBUTE_PRESERVED` diagnosticとして出力するようにした。
- [x] Phase 22.2の実装前設計として、通常blockへhidden IDを埋め込まないclean Markdown、
  sidecar v2のbaseline AST/block map、決定的な編集差分対応、stale判定、preservation
  ledger、table/macro/styleのsupport/fallback/blocked境界、拡張postconditionを
  `docs/markdown-storage-preservation-design.md`へ固定した。
- [x] Phase 22.2aでsidecar v2とlocal-only
  `page.inspect-markdown-preservation`のblock mapping reportを実装した。front matter、
  sidecar、snapshot provenanceを検証し、candidate Storageやwrite挙動は変更しない。
  page `229480` fixtureでは未変更blockを対応付け、presentation属性をledgerへ残し、
  opaque IDを明示的な未検証blockerとして検証した。
- [x] Phase 22.2b-1で、明示`preservationProfile`のlocal review modeを
  `page.prepare-markdown-update`へ追加した。source Storageを再検証してdirect top-level
  `p`/same-level headingの`text-align`と`margin-left`だけをtyped candidateへ復元する。
  unknown/duplicate style、nested/inline属性、opaque IDはblockし、preserving planは
  `applyEligible: false`で現行applyに受理させない。visible no-opはsource Storageを
  byte-for-byte保持する。
- [x] Phase 22.2b-2でv3 sidecarにinline text/range baselineを追加し、unique mapped
  block内のexact rangeだけへtyped `color`、`background-color`、`font-size`、
  `data-font-size`をlocal review candidateとして復元する。rangeをまたぐ編集、
  repeated range、nested source markupは`PRESERVATION_INLINE_MAPPING_LOST`でblockする。
  preserving planは引き続き`applyEligible: false`である。
- [x] Phase 22.2cでv4 sidecarへtop-level macro/table/storage fragmentを追加し、
  `confluence-extension`の固定grammar、sidecar digest、source fragment、unique placementを
  全て再検証してunchanged fragmentだけをlocal candidateへ再挿入する。改変・重複・欠落は
  `PRESERVATION_EXTENSION_CHANGED`でblockする。
- [x] Phase 22.2dでpreserving review planをartifact digest付きで読み直し、adapter内部の
  fake portだけへpre-read、one PUT、post-readを実装した。opaque fragmentは
  `xml-serializer-exact/v1`でcandidate位置と重複数を検証し、差異を
  `PRESERVATION_POSTCONDITION_DIVERGENCE`としてunresolvedにする。public CLIの
  applyはplan schemaを引き続き拒否し、live write経路は増やさない。
- [x] Phase 22.2eの最初のtargeted live characterizationとして、利用者指定scratch page
  `786445`へUUID形式`ac:macro-id`付き`info` macroを一件だけ追加し、version 2→3の
  root-only再取得でcandidate Storageとのbyte-identicalを確認した。v4 Markdown exportは
  macroをextension、IDをannotationとして再捕捉し、no-op preserving prepareも成功した。
  この結果は当該tenantのmacro classだけのevidenceであり、opaque IDの一般的な書込み許可や
  public preserving applyは追加しない。
- [ ] Phase 22.2e-2として、他のopaque identifier / normalization classを、classごとに
  分離したscratch-page probeでcharacterizeする。各live writeは別途明示承認を必要とし、
  計画作成だけでは接続先サイトへの書込みを許可しない。
- [x] Phase 22.2e-2aとして、table `ac:local-id`だけを対象に、append-only candidateと
  accepted Storage分類器をlocal-onlyで実装した。byte-identical保持、ID再生成、ID除去、
  移動/重複、未許可normalizationを区別するが、CLI/runtime export、live apply、
  normalization allowlistは追加していない。
- [x] Phase 22.2e-2bとして、利用者が明示承認したscratch page `786445`へtop-level table
  と`ac:local-id`を一件だけ追加した。version 3→4の独立re-readはcandidate Storageと
  byte-identicalだった。temporary probeによるliteral separatorを除去したversion 6の
  root-only exportではtableをextension/annotationとして再捕捉し、preserving prepareは
  diagnosticsなしの`no-op`となった。このevidenceは当該tenantの当該table classに限定し、
  public preserving applyやopaque identifier一般のwrite allowlistは追加しない。
- [x] Phase 22.2e-2cとして、task-list container ID、task ID/UUID、順序、完了状態を
  分離して検証するlocal-only candidate builderとaccepted Storage分類器を追加した。
  container/task IDの変更は`identifier-regenerated`、ID/UUID欠落は
  `identifier-dropped`、同一identityの順序変更または重複は
  `fragment-relocated-or-duplicated`、completion stateまたは本文だけの差分は
  未許可normalizationとして`unresolved`にする。CLI/runtime export、live apply、
  normalization allowlistは追加していない。

#### Phase 22.2e-2: opaque identifier / server normalization characterization

目的は、opaque IDを一般化してwrite可能と仮定することではなく、ConfluenceがStorageを
受理した後に「保持・正規化・再生成・破棄」のどれを行うかをidentifier class単位で観測し、
将来のpreserving apply allowlistとpostconditionへ根拠を与えることである。probe件数を
増やすこと自体を完了条件にせず、classと観測結果の対応を固定する。

対象classは次の順で扱う。

1. **table `ac:local-id`**: page `229480`のfrozen fixtureに実例があり、top-level raw
   fragment preservationとの対応を検証しやすいため、最初の追加probeとする。
2. **task list identifier**: task container/itemのID、順序、完了状態を分離して観測し、
   Markdown編集によるtask identityの誤再利用を防ぐ。
3. **別macro class**: 初回の`info` macroとは別に`status`等を一classずつ扱い、
   `ac:macro-id`、parameter、body、empty elementの正規化差を観測する。
4. **serializer normalization class**: namespace prefix、attribute順、empty element、
   insignificant whitespaceなど、意味を維持したままbyte表現が変わる候補を個別に扱う。

各probeの事前条件は次とする。

- 接続先Confluenceサイト、scratch page ID、probe class、追加または更新するfragmentを
  人間がrunごとに明示承認している。
- 既存業務pageを使わず、専用scratch pageまたは明示されたscratch child pageだけを使う。
  child pageを新規作成する場合、そのPOSTもprobeとは別の明示承認対象とする。
- root-only pre-readがcompleteで、page ID、space ID、version、Storage digestを取得できる。
- candidateは既存Storage全体を基礎に、一つのprobe fragmentだけを追加または変更する。
- candidate、期待version、base Storage digest、対象fragment、識別子、期待位置、期待重複数を
  ignored `workplace/` のrun artifactへ固定し、dry-runでrequest bodyを秘匿したまま確認する。

live probeは次の固定sequenceで行う。

```text
explicit approval for one page and one class
  -> independent root-only pre-read
  -> candidate / version / digest review
  -> one PUT（自動retryなし）
  -> independent root-only re-read
  -> candidateとaccepted Storageのclass-specific比較
  -> v4 Markdown exportでextension / annotationを再捕捉
  -> no-op preserving prepareでcandidate再構成を確認
  -> sanitized run recordとfixture候補を保存
```

観測結果は次のいずれかに分類する。

- `preserved-byte-identical`: fragment、ID、位置、重複数がcandidateと完全一致する。
- `preserved-semantically-normalized`: IDと意味構造は保持されるが、allowlist済みのserializer
  normalizationだけが発生する。許可する差分はclass-specific comparatorで明示する。
- `identifier-regenerated`: ConfluenceがIDを別値へ再生成する。
- `identifier-dropped`: ConfluenceがIDまたは対象属性を除去する。
- `fragment-relocated-or-duplicated`: 位置またはmultiplicityがcandidateと一致しない。
- `unresolved`: network/timeout/HTTP failure、再取得不能、比較不能により受理状態を断定できない。

安全規則と停止条件は次とする。

- PUTは一probeにつき一回だけとし、network failureを含め自動retryしない。
- pre-read後にversionまたはbase Storage digestが変わった場合はPUT前に停止する。
- PUT後に独立re-readできない場合は`unresolved`として止め、同じrunを再実行しない。
- candidate以外の本文、既存macro/table/task、page identity、space/parentを変更しない。
- ID再生成・破棄・fragment移動・重複を観測しても、その場で補正PUTやcleanupを行わない。
- credential、email、Authorization、本文全体、実page IDをtracked fixtureや文書へ保存しない。
- `preserved-byte-identical`以外の結果を汎用のStorage同値性へ自動昇格させない。

各classのlocal follow-upでは、sanitized fixtureとfake port testを追加し、少なくとも
正常受理、ID再生成、ID除去、位置変更、重複、post-read失敗を再現する。live evidenceは
tenant・Confluence実装時点・classに限定し、他tenantや別macro/table classへ外挿しない。

Phase 22.2e-2の完了条件は、対象classごとに次が揃うことである。

- explicit target/approval、candidate digest、pre/post version、比較結果を持つ非秘密run record
- accepted Storageからのv4 extension/annotation再捕捉結果
- no-op preserving prepare、または再構成不能を示す明示diagnostic
- class-specific comparatorとfake regression fixture
- preserving apply allowlistへ入れるか、export-only/blockのままにするかの判断

public preserving applyへの移行はPhase 22.2e-2とは分離する。少なくとも対象classの
postcondition、fail-closed diagnostic、plan schema migration、permission/confirmation、
no-retry、CLI/runtime contractを別Phaseで設計・reviewするまで、現行public applyは
preserving planを拒否し続ける。

既存pageとのID mappingによるupdate/sync、attachment uploadとreference remap、
server normalizationの詳細なimport policyはPhase 22以降に分離する。create-only importの
partial結果を自動的にsyncへ昇格させない。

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
- Markdown writable profileとStorage XML subsetの双方向mapping
- normalized Markdown構造、構造同値性、material/format-only差分分類
- update/create plan digest、artifact tamper、no-op判定
- write operationのpermission、confirmation、body schema、redaction

### integration

- in-process fake HTTP serverを利用し、接続先サイトへ接続しない
- 各初期API v2忠実操作のmethod、URL、query encoding、status、safe header、body
- list APIが既定で1 cursor pageだけを取得すること
- rootのみ、3階層、複数cursor、attachmentsありのgolden export
- 途中の403/404/429/5xx、timeout、download途中切断
- 既存出力、上限到達、非page child、未知APIフィールド
- CLI stdin/stdout/stderr/exit code
- offline prepareのdeterministic artifact一式とworking Markdown非上書き
- apply直前のversion/digest競合、PUT後再取得、server normalization、postcondition divergence
- uncertain responseを含むwrite failureで自動retryしないこと

### optional live smoke

接続先サイトへのread-only smokeは通常testから分離し、利用者が明示的に実行した場合だけ環境変数から接続する。fixtureやlogへresponse本文と認証情報を保存しない。

write smokeはPhase 20まで実行しなかった。Phase 20では利用者指定scratch page/parentだけを対象に
updateとchild createを検証済みである。Phase 21のimport live smokeは別runbookとし、利用者が
専用space、parent、plan digest、permission、approvalを明示するまで実行しない。通常test、CI、
package smokeは引き続きfake transportだけを使う。

## 9. 今後の実装順と移行ゲート

1. Phase 13でBlogpost/Labelの双方向relationを追加する。
2. Phase 14でCustom Contentの基礎readを追加し、read-only endpoint拡張を停止する。
3. Phase 15でwritable subset、構造同値性、plan schemaを規範化する。この契約が完成するまでwrite operationへ着手しない。
4. Phase 16でoffline prepareを完成させる。`Mw -> Xc -> Mc`のmaterial差分がゼロでない限りapply-eligibleにしない。
5. Phase 17でAPI忠実`updatePage`と書込みpermission基盤をfake transportだけで実装する。
6. Phase 18でreviewed apply、競合検出、再取得、postcondition検証を実装する。
7. Phase 19でupdateと同じprepare/apply境界を使うPage createを追加する。
8. Phase 20で利用者指定scratch pageに限定したlive write smokeと配布準備を行う。
9. Phase 21でStorage snapshotをsource ID mapping付きのcreate-only importへ固定する。

移行ゲート:

- Phase 14 -> 15: deferred API一覧が合意され、無目的なread coverage追加が止まっている
- Phase 15 -> 16: writable subsetと構造同値性がfixtureで規範化されている
- Phase 16 -> 17: offline prepareがcredential/network非依存で決定的に動く
- Phase 17 -> 18: write permission、confirmation、body redaction、失敗契約がfake transportで通る
- Phase 18 -> 19: updateの競合・再取得・postcondition処理が安定している
- Phase 19 -> 20: live mutation以外の全検証がoffline/fake transportで完了している
- Phase 20 -> 21: export snapshotの構造・Storage body・treeがimport入力として検証可能である
- Phase 21 -> 22: create-only importのmapping、partial attempt、no-retry、accepted Storageがfake transportで安定している

delete、arbitrary Storage XML merge、自動競合解消、自動retry、working Markdown上書きは全Phaseで対象外とする。`miku-confluence-skills`、MCP、Jiraは別製品・別レイヤーのままで、このCLI計画へ含めない。

## 10. 次の着手単位

Phase 22.2dとPhase 22.2eの初回`info` macro characterizationまで完了している。次の
着手候補はPhase 22.2e-2のtable `ac:local-id` probeである。まずlocal-onlyでprobe契約と
artifactを準備し、live writeの直前に接続先Confluenceサイト、scratch page ID、fragment、
一回のPUTについて人間の明示承認を得る。計画承認だけをlive write承認として扱わない。

table probe後はtask list、別macro class、serializer normalizationを順に検討するが、
各classは独立runとし、前のprobeの承認を次へ流用しない。既存pageとのupdate/sync、
attachment upload、Storage reference remap、public preserving apply、live importはこの
characterizationに含めず、それぞれ具体的な移行要件と別の安全計画が決まるまで着手しない。
