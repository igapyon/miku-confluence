# miku-confluence

`miku-confluence` は、Atlassian Confluence Cloud を REST API 経由で扱うための CLI ツールです。

Confluence REST API v2 を中核とし、再現可能なCLI操作と機械可読な結果を提供します。

## 基本方針

- Confluence Cloud を対象とする
- 製品の中核では Confluence REST API v2 を直接利用する
- CLI、製品コア、Confluence APIアダプターを分離する
- 認証情報をソースコードや生成物へ保存しない
- MCP対応が必要になった場合は、製品コアを利用する独立したアダプターとして検討する
- Jira対応は本プロジェクトに含めず、必要になった場合は別プロジェクトとして検討する

## 想定アーキテクチャ

```text
CLI
 └─ Product Core
     └─ Confluence REST API v2 Adapter
         └─ Atlassian Confluence Cloud
```

## 現在の実装状態

Phase 19として、TypeScript / Node.js基盤、固定されたOpenAPI v2 metadata、
reviewed policy catalog、HTTPS設定、Basic認証、注入可能HTTP executor、
lossless JSON response処理、初期20 API v2 read-only operationのCLI call、page ID主体の
`page.export-subtree` snapshot export、添付ファイルのstreaming保存、complete
snapshotを入力にするoffline `snapshot.export-markdown`（人間用の階層ナビゲーション
`index.md`を含む）、およびcomplete snapshotと
編集済みMarkdownから候補Storage XML・差分・immutable update planを生成する
offline `page.prepare-markdown-update`、reviewed policy・`UPDATE` permission・
confirmationを備えたAPI v2忠実操作 `api.v2.updatePage`、およびimmutable planを
再検証して再取得・PUT・postconditionを扱う `page.apply-markdown-update` を実装済みです。
さらに `api.v2.createPage`、local-onlyの `page.prepare-markdown-create`、immutable planを
検証してPOST・再取得・postconditionを扱う `page.apply-markdown-create` を実装済みです。
Issue #12のprofileとして、local-only `article.prepare-confluence-create` と
guarded `article.apply-confluence-create` を追加しました。前者はYAML front matterの`title`と
対応範囲のMarkdownからimmutable article create planを生成し、後者はplan digestを再検証して
page create、v1 multipart image upload、v2 read-backを一回ずつ実行します。実行には環境と
`--allow` の両方で `CREATE,UPDATE`、さらに `--confirm-destructive` が必要です。live create/uploadは
fresh targetを指定し、利用者が明示承認した場合にだけ実行してください。相対PNG/JPEG/GIF/WebP画像は安全な
digest-bound manifestと位置を保つStorage candidateへ記録されます。
separate top-levelのplain-text task listは
tenant限定の実証に基づくローカル候補としてのみ生成します。

```text
npm install
npm run build
node bundle/miku-confluence.mjs operations list
node bundle/miku-confluence.mjs operations list --summary
node bundle/miku-confluence.mjs operations describe api.v2.getPageById
```

AI agentは、まず`operations list --summary`で操作候補を取得し、
`operations describe <operation>`で入力JSON Schemaと安全条件を確認してから、
`call <operation> --dry-run`で検証します。CREATE/UPDATE/DELETEの実行は、利用者の
明示承認を得た後に必要な`--allow`と`--confirm-destructive`を指定します。

metadataコマンドと `--dry-run` はcredential、Confluence接続、filesystemへの
書込みを必要としません。初期20 API v2 read-only operation、`page.export-subtree`、
`snapshot.export-markdown`、`page.prepare-markdown-update`、`page.apply-markdown-update`、
`page.prepare-markdown-create`、`page.apply-markdown-create`、`api.v2.updatePage`、`api.v2.createPage` は
`implemented` として `call` 可能です。加えてarticle profileの
`article.prepare-confluence-create` と `article.apply-confluence-create` も `implemented` として `call` 可能です。`api.v2.updatePage` の通常実行には、環境と
`--allow` の両方で `UPDATE`、`api.v2.createPage` の通常実行には両方で `CREATE`、
いずれも `--confirm-destructive` が必要です。`article.apply-confluence-create` は両方で
`CREATE,UPDATE` と `--confirm-destructive` が必要です。snapshotは
`pages/<pageId>/` と `tree.json` に保存され、既存の出力先は上書きしません。
`includeAttachments: true` ではmetadata cursor走査、安全なredirect処理、
streaming byte上限付きbinary保存を実行します。

## Build and verification

```text
npm install
npm test
npm run build
npm run smoke:cli
npm run smoke:bundle
npm run smoke:runtime
npm run pack:check
npm run archive:source
```

`smoke:cli` はbundleからAPI faithful operationとWorkflowのdry-runを、
`smoke:bundle` は配布用CLI/runtime bundleの起動とexportを、
`smoke:runtime` はTypeScript出力のimport可能なruntimeを検査します。`pack:check` は配布packageに
CLI bundle、runtime、declaration、README、LICENSEが含まれ、local work areaや
credential fileが含まれないことを検査します。`archive:source` は現在のcommitから
`workplace/source-archives/` にsource archiveを生成します。

GitHub Release を `v<package.jsonのversion>`（またはドット区切りのsuffix付き）で公開すると、
release workflowがNode.js 24でtest・build・smoke・package checkを実行し、次の3ファイルを
Releaseへ添付します。

- `miku-confluence-<version>.mjs`（実行可能CLI bundle）
- `miku-confluence-runtime-<version>.mjs`（import可能runtime bundle）
- `miku-confluence-<version>-sources.tgz`（tag時点のsource archive）

read-only exportには、環境変数 `MIKU_CONFLUENCE_BASE_URL`、
`MIKU_CONFLUENCE_EMAIL`、`MIKU_CONFLUENCE_API_TOKEN` を指定します。

実Confluenceへのread-only接続、root-only smoke、snapshot確認とcredentialの
扱いは、[Live Read-only Export Guide](docs/live-readonly-export.md) を参照してください。
Atlassian API tokenの作成と `.env` への設定は、
[Atlassian API Token Setup](docs/atlassian-api-token.md) を参照してください。
実際の更新または子Page作成は、利用者が明示したscratch pageまたは専用spaceに限定し、
[Live Write Runbook](docs/live-write-runbook.md) のimmutable plan reviewと確認手順に従います。

```text
node bundle/miku-confluence.mjs call page.export-subtree --input export-input.json
node bundle/miku-confluence.mjs call snapshot.export-markdown --input markdown-input.json
node bundle/miku-confluence.mjs call page.prepare-markdown-update --input markdown-update-input.json
node bundle/miku-confluence.mjs call page.apply-markdown-update --allow UPDATE --confirm-destructive --input markdown-apply-input.json
node bundle/miku-confluence.mjs call api.v2.updatePage --allow UPDATE --dry-run --input update-page-input.json
node bundle/miku-confluence.mjs call page.prepare-markdown-create --input markdown-create-input.json
node bundle/miku-confluence.mjs call page.apply-markdown-create --allow CREATE --confirm-destructive --input markdown-create-apply-input.json
node bundle/miku-confluence.mjs call api.v2.createPage --allow CREATE --dry-run --input create-page-input.json
```

Markdown出力のレイアウト、storage XMLの未対応要素を明示的なfallbackとして
残す方針、attachment mappingは
[Snapshot-to-Markdown Format](docs/markdown-export-format.md) を参照してください。

将来のPage更新に先立つMarkdown/Storageの書込み可能範囲、構造同値性、
no-op判定、immutable plan artifactは
[Markdown/Storage Writable Profile v1](docs/markdown-storage-write-profile.md) に
規範化しています。Phase 16のprepareはローカルfilesystemだけを扱い、credential、
環境変数、network、Confluenceへの書込みには触れません。Phase 18の
`page.apply-markdown-update` はexact plan digestと`--confirm-destructive`を受け、
PUT直前の再取得でversionとbase Storage XML digestを照合します。成功PUT後も再取得・
postcondition検証が完了するまで成功とせず、working Markdownは変更しません。
Phase 19の `page.prepare-markdown-create` はspace ID、親page ID、titleと候補Storageを
immutable planへ固定します。`page.apply-markdown-create` はexact plan digestのもとで
一回だけPOSTし、作成されたpage IDを再取得してpostconditionを検証します。root-level
作成は扱わず、既存親page配下の作成だけを対象とします。どちらのwrite workflowも
自動retry、merge、working Markdown上書きを行いません。

## AI Agent Notes

このリポジトリで作業を始める前に、`GOAL.md`、`TODO.md`、`DECISIONS.md`、`HANDOFF.md` を確認してください。これらのファイルにAI agent作業の目的、現在のタスク、判断、引き継ぎ事項を記録します。

## ステータス

Phase 19 complete — guarded Markdown-to-new-page creation, re-read verification, and immutable create plans. Phase 20 scratch-page update and designated-parent child-page create verification are complete.

## ライセンス

Apache License 2.0。詳細は [LICENSE](LICENSE) を参照してください。

## 商標について

AtlassianおよびConfluenceはAtlassianの商標です。本プロジェクトはAtlassianによる公式プロジェクトではなく、同社との提携または承認を示すものではありません。
