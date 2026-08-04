---
purpose: ai-agent-goal
read_when:
  - before_starting_work
  - before_finishing_work
  - when_scope_is_unclear
update_when:
  - goal_changes
  - done_conditions_change
  - stop_conditions_change
---

# Goal

This file defines what the AI agent is trying to accomplish.
Read this before starting work, before deciding that work is complete, and whenever scope becomes unclear.

## Objective

`README.md` の構想を基に、Atlassian Confluence Cloud REST API v2 を安全かつ再現可能に扱う TypeScript / Node.js CLI `miku-confluence` を、miku-soft の 10 main application として段階的に作成する。

## Done

- CLI、Product Core、Confluence API Adapter が分離され、公開契約が文書化されている
- 公式OpenAPIへ追跡可能なAPI v2忠実操作と、複数操作を合成するWorkflowが分離されている
- space と page の read-only 操作、および安全ゲート付きの page 書込み操作が実装されている
- stdout の機械可読JSON、stderrの秘匿済み診断、終了コード、カーソルページングがテストされている
- CLI bundle、import可能なruntime bundle、source archiveを再現可能に生成・検証できる
- README、docs、TODO、テスト、リポジトリ運用規約が実装状態と一致している

## Stop

- Jira、Web App、Agent Skills、MCPなど、現在のConfluence CLI本体を越える層を実装対象へ追加する必要が生じた
- テナント（接続先Confluenceサイト）への書込み・削除、認証情報ファイルの作成、またはGitHub上の操作に明示的な利用者許可が必要になった
- `TODO.md` の `Retry Log` に同じ原因の失敗が3回記録された
- 公開配布前の認証方式としてAPIトークン継続かOAuth 2.0 (3LO)移行かを決める必要が生じた
