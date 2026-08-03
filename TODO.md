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
- [ ] Phase 7: Issue #2としてAPI v2 snapshotからMarkdownへの変換へ進む

### Blockers

- なし。次の実装作業はIssue #2のAPI v2 snapshotからMarkdownへの変換。利用者がroot page IDと出力先を指定したら、merge後の任意read-only live smokeも実施する

### Retry Log

Use this section only when the same task or error is repeated.
If the same failure appears 3 times, stop and ask the user.

- なし
