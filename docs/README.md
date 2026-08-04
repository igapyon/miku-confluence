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
   Markdown output, macro fallback, and ID-based attachment mapping
6. [Markdown/Storage writable profile](markdown-storage-write-profile.md) —
   normative writable subset plus the implemented offline prepare boundary:
   normalization, structural equivalence, no-op, references, and immutable
   update-plan artifacts
7. [Security and authentication](security-and-auth.md) — environment,
   credentials, redaction, redirects, limits, and filesystem safety
8. [Atlassian API token setup](atlassian-api-token.md) — creating a
   direct-site token, local `.env` setup, and revocation
9. [Live read-only export](live-readonly-export.md) — environment setup,
   bounded live smoke, snapshot verification, and credential cleanup
10. [miku-soft reference](miku-soft-reference.md) — product boundary,
   architecture, sibling references, repository shape, and quality gates

## Design studies

- [Markdown-to-Storage update workflow](markdown-to-storage-update-study.md) —
  background design study for canonical Storage XML, reviewed Markdown edits,
  guarded PUT, and post-update verification; its Phase 15 representation
  questions are resolved by the normative writable profile above

Machine-readable contract schemas are in [`schemas/`](schemas/), including the
input contract for `page.prepare-markdown-update`. Minimal
implementation-independent examples are in
[`test/fixtures/contracts/`](../test/fixtures/contracts/).

## Scope boundary

These documents define the CLI, Product Core, Confluence REST API v2 adapter,
Workflow, runtime, and distribution artifacts. Agent Skills and MCP are
separate future products and are not part of the initial implementation.
