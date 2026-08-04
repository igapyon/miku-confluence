---
purpose: ai-agent-todo
read_when:
  - before_starting_work
  - during_work
  - before_finishing_work
update_when:
  - task_status_changes
  - new_task_is_found
  - blocker_is_found
  - repeated_failure_is_found
---

# Todo

This file tracks the active tasks, blockers, and repeated failures for the AI agent.
Use `HANDOFF.md` for compact resume notes for the next human or agent.

## AI Agent Current Tasks

This section tracks active work items for AI agents.
Update this section while working. Do not rewrite unrelated TODO items.

### Tasks

- [x] Phase 0: API v2忠実操作、Workflow、CLI製品境界、snapshot、認証・安全性の契約を `docs/` に定義する
- [x] Phase 1: TypeScript / Node.js基盤、OpenAPI由来catalog、reviewed policy overlay、JSON envelopeを整備する
- [x] Phase 2: API v2忠実executor、環境変数設定、Basic認証、HTTP transport、エラー正規化を実装する
- [x] Phase 3: Page、Children、Attachmentの初期API v2忠実操作とcursor iteratorを実装する
- [x] Phase 4: API忠実操作を合成し、attachmentなしの `page.export-subtree` snapshot縦切りを実装・検証する
- [x] Phase 5: attachment取得、安全上限、部分失敗、`complete: false`を実装・検証する
- [x] Phase 6: CLI/runtime bundle、source archive、smoke test、文書同期を整備する
- [x] Phase 7: Issue #2としてAPI v2 snapshotからMarkdownへの変換と、人間用の決定的な階層`index.md`を実装・検証する
- [x] Phase 8: Spaceのlist/get、Space内および横断Page listのAPI v2 read-only operationを実装・検証する
- [x] Phase 9: LabelのlistとLabel配下Page listのAPI v2 read-only operationを実装・検証する
- [x] Phase 10: Page/SpaceからのLabel list API v2 read-only operationを実装・検証する
- [x] Phase 11: AttachmentとLabelの相互list API v2 read-only operationを実装・検証する
- [x] Phase 12: Blogpostのlist/get API v2 read-only operationを実装・検証する
- [x] Phase 13: BlogpostとLabelの相互list API v2 read-only operationを実装・検証する
- [x] Phase 14: Custom Contentのlist/get API v2 read-only operationを実装し、read-only coverageを閉じる
- [x] Phase 15: Markdown/Storage writable profile、構造同値性、update plan schemaとfixtureを規範化する
- [x] Phase 16: complete snapshotと編集済みMarkdownからlocal-only update planを作る `page.prepare-markdown-update` を実装・検証する
- [x] Phase 17: API忠実`api.v2.updatePage`、request body、UPDATE permission、confirmation、safe dry-runをfake transportで実装・検証する
- [x] Phase 18: reviewed `page.apply-markdown-update`、plan/artifact digest、pre/postcondition re-read、unresolved attempt artifactをfake transportで実装・検証する
- [x] Phase 19: `api.v2.createPage`、local-only create plan、reviewed child-page create apply、POST後re-readとunresolved attempt artifactをfake transportで実装・検証する
- [x] Phase 20: 利用者指定scratch pageに限定したlive update runbook、no-op/正常update/version conflict/postcondition検証、指定parent配下のlive create、配布準備を完了する
- [x] Phase 21: complete Storage snapshotをsource ID mapping付きcreate-only importへprepare/applyし、fake transportでpartial/no-retry/accepted Storageを検証する
- [x] Phase 22.1: page `229480`のsanitized frozen conformance fixture、page出自front matter、block属性sidecar、loss diagnosticをread-only Markdown exportへ追加する
- [x] Phase 22.2 design: clean Markdown、sidecar baseline block map、stale検知、preservation ledger、table/macro/style境界、拡張postconditionを規範化する
- [x] Phase 22.2a: sidecar v2とlocal-only `page.inspect-markdown-preservation`のblock mapping reportを実装し、candidate Storageとwrite挙動を変更せずに、stale/ambiguous/opaque ID blockerを検証する
- [x] Phase 22.2b-1: direct top-level `text-align`/`margin-left`をtyped local candidateへ復元し、preserving planをreview-onlyに固定する
- [x] Phase 22.2b-2: sidecar v3のexact inline rangeを追加し、typed `color`/`background-color`/`font-size`/`data-font-size`をreview-only candidateへ復元する
- [x] Phase 22.2c: sidecar v4のraw fragmentと`confluence-extension`を追加し、unchanged top-level macro/tableをreview-only candidateへ再挿入する
- [x] Phase 22.2d: preserving review planをadapter内部のfake portだけでpre-read / one PUT / post-readし、opaque fragmentの位置・重複数・内容をpostcondition検証する
- [x] Phase 22.2e（初回）: 指定scratch page `786445`へUUID形式`ac:macro-id`付き`info` macroを一件だけ追加し、独立re-readでbyte-identical保持、v4 export再捕捉、no-op preserving prepareを確認する
- [x] Phase 22.2e-2a: table `ac:local-id`のappend-only local probe candidateとaccepted Storage分類器を実装し、byte-identical、ID再生成/除去、移動/重複、未許可normalizationをfake dataで検証する
- [x] Phase 22.2e-2b: 利用者が明示承認したscratch page `786445`でtable `ac:local-id`を一件characterizeし、version 3→4のindependent re-readでbyte-identical保持を確認した。temporary probeのliteral separatorを除去後、version 6のroot-only exportとpreserving no-op prepareも成功した
- [x] Phase 22.2e-2c: task-list container ID、task ID/UUID、順序、完了状態を対象に、append-only local probe candidateとaccepted Storage分類器を実装し、fake dataで保持・再生成・削除・順序変更・状態変更・移動/重複を検証する
- [x] 2026-08-05保守: update/create/preserving/snapshot-import plan生成のatomic artifact writerを共通化し、path境界・digest・JSON・finalize/abort/競合を回帰検証した。shared CI/Release upliftはproduct-owner方針未承認のためdeferred。`npm test`（161 tests）、build、CLI/bundle/runtime smoke、package checkが成功した
- [x] 2026-08-05 AI agent向けCLI発見性: root/subcommandの`--help`、`operations list --summary`、`operations list`→`operations describe`→`call --dry-run`→明示承認済みwriteの導線を実装した。stdin JSON・権限・stream/exit code・`--version`契約を明示し、CLI/bundleの回帰テストで固定した。`npm test`（163 tests）、build、CLI/bundle/runtime smoke、package checkが成功した
- [ ] 必要に応じ、task list、別macro class、serializer normalizationを、それぞれ別途明示承認したscratch-page probeでcharacterizeする

### Blockers

- なし。Phase 22.2eで`info` macroの`ac:macro-id`、Phase 22.2e-2bでtop-level tableの`ac:local-id`を当該tenantのscratch pageでcharacterizeした。opaque identifier一般の書込み許可、public preserving apply、live import、existing-page sync、attachment upload、reference remapは着手しない。追加のidentifier probeは別途明示承認が必要である。

### Retry Log

Use this section only when the same task or error is repeated.
If the same failure appears 3 times, stop and ask the user.

- なし
