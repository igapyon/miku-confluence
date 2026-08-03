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

Phase 6として、TypeScript / Node.js基盤、固定されたOpenAPI v2 metadata、
reviewed policy catalog、HTTPS設定、Basic認証、注入可能HTTP executor、
lossless JSON response処理、初期4 API v2 operationのCLI call、page ID主体の
`page.export-subtree` snapshot export、添付ファイルのstreaming保存を実装済みです。

```text
npm install
npm run build
node bundle/miku-confluence.mjs operations list
node bundle/miku-confluence.mjs operations describe api.v2.getPageById
```

metadataコマンドと `--dry-run` はcredential、Confluence接続、filesystemへの
書込みを必要としません。初期4 API v2 operationと
`page.export-subtree` は `implemented` として `call` 可能です。snapshotは
`pages/<pageId>/` と `tree.json` に保存され、既存の出力先は上書きしません。
`includeAttachments: true` ではmetadata cursor走査、安全なredirect処理、
streaming byte上限付きbinary保存を実行します。

## Build and verification

```text
npm install
npm test
npm run build
npm run smoke:cli
npm run smoke:runtime
npm run pack:check
npm run archive:source
```

`smoke:cli` はbundleからAPI faithful operationとWorkflowのdry-runを、
`smoke:runtime` はimport可能なruntimeを検査します。`pack:check` は配布packageに
CLI bundle、runtime、declaration、README、LICENSEが含まれ、local work areaや
credential fileが含まれないことを検査します。`archive:source` は現在のcommitから
`workplace/source-archives/` にsource archiveを生成します。

read-only exportには、環境変数 `MIKU_CONFLUENCE_BASE_URL`、
`MIKU_CONFLUENCE_EMAIL`、`MIKU_CONFLUENCE_API_TOKEN` を指定します。

```text
node bundle/miku-confluence.mjs call page.export-subtree --input export-input.json
```

## AI Agent Notes

このリポジトリで作業を始める前に、`GOAL.md`、`TODO.md`、`DECISIONS.md`、`HANDOFF.md` を確認してください。これらのファイルにAI agent作業の目的、現在のタスク、判断、引き継ぎ事項を記録します。

## ステータス

Phase 6 complete — distributable CLI bundle, runtime, package, and source archive checks

## ライセンス

Apache License 2.0。詳細は [LICENSE](LICENSE) を参照してください。

## 商標について

AtlassianおよびConfluenceはAtlassianの商標です。本プロジェクトはAtlassianによる公式プロジェクトではなく、同社との提携または承認を示すものではありません。
