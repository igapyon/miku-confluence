# miku-confluence Documentation

This directory contains the implementation contracts for the
`miku-confluence` CLI.

## Implementation contracts

Read in this order:

1. [CLI contract](cli-contract.md) — commands, JSON envelopes, diagnostics,
   streams, permissions, and exit codes
2. [API v2 operation model](api-v2-operation-model.md) — OpenAPI provenance,
   faithful-operation rules, policy overlay, and pagination ownership
3. [Confluence REST API v2 mapping](confluence-rest-v2-mapping.md) — exact
   initial operation IDs, paths, parameters, scopes, and reviewed divergences
4. [Snapshot format](snapshot-format.md) — `page.export-subtree` input,
   page-ID-based filesystem layout, completeness, and deterministic ordering
5. [Snapshot-to-Markdown format](markdown-export-format.md) — offline derived
   Markdown output, front matter, attribute sidecar, macro fallback, and
   ID-based attachment mapping
6. [Markdown/Storage writable profile](markdown-storage-write-profile.md) —
   normative writable subset plus the implemented update/create prepare and
   reviewed apply boundaries: normalization, structural equivalence, no-op,
   references, immutable plans, and postcondition artifacts
   (the separate preserving review profile is described in item 7)
7. [Markdown/Storage preservation round-trip](markdown-storage-preservation-design.md) —
   clean Markdown, sidecar mapping, and the implemented local-only typed
   presentation candidate review boundary
8. [Storage snapshot import format](snapshot-import-format.md) — complete
   Storage snapshot validation, immutable create-only plan, target-tree mapping,
   confirmation, and partial-attempt handling
9. [Security and authentication](security-and-auth.md) — environment,
   credentials, redaction, redirects, limits, and filesystem safety
10. [Atlassian API token setup](atlassian-api-token.md) — creating a
   direct-site token, local `.env` setup, and revocation
11. [Live read-only export](live-readonly-export.md) — environment setup,
   bounded live smoke, snapshot verification, and credential cleanup
12. [Live write runbook](live-write-runbook.md) — designated scratch-page or
   dedicated-space procedure, immutable plan review, one-time mutation, and
   stop conditions
13. [miku-soft reference](miku-soft-reference.md) — product boundary,
   architecture, sibling references, repository shape, and quality gates

## Additional design study
- [Markdown-to-Storage update workflow](markdown-to-storage-update-study.md) —
  background design study for canonical Storage XML, reviewed Markdown edits,
  guarded PUT, and post-update verification; its Phase 15 representation
  questions are resolved by the normative writable profile above
- [Markdown article import profile](markdown-article-import-profile.md) —
  proposed, versioned opt-in profile for Issue #12; its initial local-only
  slice is intentionally separate from the existing writable profile

Machine-readable contract schemas are in [`schemas/`](schemas/), including the
input contracts for `page.prepare-markdown-update`, `page.apply-markdown-update`,
`page.prepare-markdown-create`, `page.apply-markdown-create`,
`snapshot.prepare-import`, `snapshot.apply-import`,
`article.prepare-confluence-create`, `article.apply-confluence-create`, and the
guarded article-create plan,
`page.inspect-markdown-preservation`, and the v2
`markdown-page-attributes` sidecar. Minimal
implementation-independent examples are in
[`test/fixtures/contracts/`](../test/fixtures/contracts/).

## Scope boundary

These documents define the CLI, Product Core, Confluence REST API v2 adapter,
Workflow, runtime, and distribution artifacts. Agent Skills and MCP are
separate future products and are not part of the initial implementation.
