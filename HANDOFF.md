---
purpose: ai-agent-handoff
read_when:
  - before_resuming_work
  - before_handing_off_work
  - when_context_is_missing
update_when:
  - work_is_paused
  - handoff_summary_changes
  - verification_status_changes
---

# Handoff

This file summarizes the current working state for the next human or AI agent.
Keep it concise. Do not use this as a full work log or a replacement for `TODO.md` and `DECISIONS.md`.

## Current State

- `README.md` とGitHub Issue #4に基づく実装計画を `PLAN.md` に作成した
- 製品境界はCLI、Product Core、API Adapter、Workflow、runtime、bundle。SkillsとMCPは別途設計する
- 公式OpenAPIへ追跡可能なAPI v2忠実層と、複数操作を合成するWorkflow層を分離する
- 最初の利用可能なWorkflowは `page.export-subtree` によるConfluence REST API v2 snapshot export
- 先に `getPageById`、`getPageDirectChildren`、`getPageAttachments`、`getAttachmentById` の忠実操作を実装する
- snapshotはpage ID主体で保存し、階層は `tree.json` に分離する
- Phase 0を完了し、CLI、API operation model、API mapping、snapshot、認証・安全性、miku-soft参照の契約文書を `docs/` に作成した
- snapshot入力・出力・diagnostics用JSON Schemaと、API envelope・1ページsnapshotの最小fixtureを作成した
- Phase 1を完了し、Node.js 22+ / strict TypeScript package、Vitest、esbuild CLI bundle、importable runtimeを作成した
- `src/generated/confluence-v2-operations.ts` は固定OpenAPIから生成され、source schemaと精度保護用のeffective schemaを保持する
- `operations list/describe` はreview済みの planned / implemented / excluded catalogをcredentialなし・networkなしで公開する。Phase 1では全entryをplannedとして安全に拒否し、実装済みentryだけを後続Phaseでexecutableへ移す
- Phase 2を完了し、HTTPS origin検証、環境permission解析、Basic authorization生成、OpenAPI metadataに基づくpath/query検証・組立、injected fetch、manual redirect、timeout、safe header allowlist、lossless JSON、HTTP/network error正規化を実装した
- executorはenvironment permissionを再検査する。実テナントへ接続する通常テストは存在しない
- Phase 3を完了し、初期4 API operationをimplementedへ移した。CLI `call` はstdin/file JSON、`--allow`、`--dry-run`、safe `--verbose` を扱い、実行時はglobal fetchを明示注入する
- API faithful operationは常に1 HTTP requestだけを行う。`pagination.ts` のbounded iteratorはWorkflow専用で、same-origin・同collection path・cycle・上限を検査する
- Phase 4を完了し、`page.export-subtree` をimplementedへ移した。Workflowは公開API operation portを介してpage取得とdirect-childrenを呼び、BFS、page ID主体のtree、non-page child診断、重複/cycle/limitによるpartial snapshot、stagingからのfinalizeを実装した
- Phase 5を完了し、`includeAttachments: true` でpage attachment metadataをcursor走査する。API metadata取得、same-origin initial link検証、最大5 redirect、cross-originへのcredential非転送、streaming byte limit、`content.json`を実装した
- attachment snapshotは `pages/<pageId>/attachments/<attachmentId>/` にmetadata、content manifest、binaryを保存する。known download-link fieldsはmetadataからredactし、失敗時はmetadataを残して `complete: false` にする
- Phase 6を完了し、CLI bundleのAPI/Workflow dry-run、importable runtime、`npm pack --dry-run --json`のrequired/excluded file manifestを検査するscriptと、committed `HEAD`からsource archiveを作るscriptを追加した
- AI agent状態管理用の `GOAL.md`、`TODO.md`、`DECISIONS.md`、`HANDOFF.md` を初期化した
- `README.md` は状態管理開始前から未追跡だったため、内容を維持したままAI Agent Notesだけを追加した

## Next Action

- merge後、利用者が指定するroot page IDと新規出力directoryに限定してread-only live smokeを行う。その後の実装作業はIssue #2のsnapshot-to-Markdown変換

## Relevant Files

- `README.md`: 製品構想と現在のPlanning状態
- `PLAN.md`: API v2忠実層を土台にIssue #4 Workflowを作る実装順、契約、構成、検証ゲート
- `docs/README.md`: Phase 0契約文書の入口と読む順序
- `docs/schemas/`: Workflow入力、snapshot、diagnosticsのJSON Schema
- `test/fixtures/contracts/`: API envelopeと最小snapshotの契約fixture
- `package.json`: build、test、CLI smoke、OpenAPI maintenance command
- `src/core/operation-catalog.ts`: generated metadata、policy、Workflowを統合するcatalog
- `src/cli.ts`: metadata command、API faithful call、Workflow callのCLI entrypoint
- `scripts/update-confluence-openapi.mjs`: 明示的なOpenAPI取得・正規化・差分検出
- `src/adapters/confluence-v2/`: Access Context、Basic auth、request builder、HTTP executor、redaction
- `src/core/json.ts`: lossless JSON serializer。API responseを通常の `JSON.stringify` に通さない
- `src/product.ts`: call-level permission、dry-run、adapter invocationを接続するProduct Core
- `src/adapters/confluence-v2/pagination.ts`: Workflow専用のnext link検証とbounded iteration
- `src/adapters/confluence-v2/attachment-download.ts`: initial link検証、redirect credential分離、streaming download
- `src/core/workflows/export-subtree.ts`: Workflow input、BFS traversal、API operation port、partial snapshot判定
- `src/adapters/filesystem/snapshot-writer.ts`: page ID artifact write、staging、existing output拒否、finalize
- `scripts/cli-smoke.mjs`, `scripts/runtime-smoke.mjs`, `scripts/pack-check.mjs`, `scripts/create-source-archive.mjs`: Phase 6の配布検証とsource archive
- `GOAL.md`: プロジェクト全体の目的、完了条件、停止条件
- `TODO.md`: 段階計画と現在の次作業
- `DECISIONS.md`: 合意済みのアーキテクチャ、安全性、参照プロジェクト
- `../miku-readfile`: miku-soft main applicationの構造参照
- `../backlog-api`: ネットワークAPI CLIの安全設計参照

## Watch Outs

- `README.md` は未追跡の利用者作成ファイルとして扱い、上書きや破棄をしない
- GitHub repository、push、PR、ReleaseなどのGitHub操作は人間が担当する
- 実テナントへの書込み・削除や認証情報ファイル作成は、利用者の明示的な依頼なしに行わない

## Last Verification

- 2026-08-03: Phase 0契約文書、JSON Schema、fixtureを作成。全JSONの構文、文書内相対リンク、入力既定値とmanifestの一致、API envelopeとpage artifactの一致、storage本文のbyte一致、diagnostic code一覧、公式OpenAPIの4 operation・scope・deprecated endpoint・SHA-256を検査
- 2026-08-03: Phase 1で `npm test`（8 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功
- 2026-08-03: Phase 2で `npm test`（18 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。全adapter testはcanary credentialとinjected fake fetchだけを使用
- 2026-08-03: Phase 3で `npm test`（31 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。全CLI・pagination testはcanary credentialとinjected fake fetchだけを使用
- 2026-08-03: Phase 4で `npm test`（37 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。BFS、child cursor、stable child order、non-page child、duplicate/cycle partial snapshot、storage byte preservation、CLI workflowをinjected API caller/fake fetchだけで検証した
- 2026-08-04: Phase 5で `npm test`（41 tests）、`npm run build`、`npm run smoke:cli`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功。attachment metadata cursor、createdAt順、metadata download-link redaction、binary streaming、byte-limit partial snapshot、cross-origin redirectへのcredential非転送をinjected port/fake fetchだけで検証した
- 2026-08-04: Phase 6で `npm test`（41 tests）、`npm run build`、`npm run smoke:cli`、`npm run smoke:runtime`、`npm run pack:check`、固定OpenAPI入力によるgenerated metadata checkが成功
