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
- [x] Phase 7: Issue #2としてAPI v2 snapshotからMarkdownへの変換を実装・検証する
- [x] Phase 8: Spaceのlist/get、Space内および横断Page listのAPI v2 read-only operationを実装・検証する
- [x] Phase 9: LabelのlistとLabel配下Page listのAPI v2 read-only operationを実装・検証する
- [x] Phase 10: Page/SpaceからのLabel list API v2 read-only operationを実装・検証する
- [x] Phase 11: AttachmentとLabelの相互list API v2 read-only operationを実装・検証する
- [x] Phase 12: Blogpostのlist/get API v2 read-only operationを実装・検証する
- [x] Phase 13: BlogpostとLabelの相互list API v2 read-only operationを実装・検証する
- [x] Phase 14: Custom Contentのlist/get API v2 read-only operationを実装し、read-only coverageを閉じる
- [x] Phase 15: Markdown/Storage writable profile、構造同値性、update plan schemaとfixtureを規範化する
- [x] Phase 16: complete snapshotと編集済みMarkdownからlocal-only update planを作る `page.prepare-markdown-update` を実装・検証する

### Blockers

- なし。次の実装はPhase 17のAPI v2忠実`updatePage`と書込み安全基盤。fake transportだけで検証し、接続先サイトへのPUTは行わない。

### Retry Log

Use this section only when the same task or error is repeated.
If the same failure appears 3 times, stop and ask the user.

- なし
