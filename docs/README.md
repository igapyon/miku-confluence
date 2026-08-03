# miku-confluence Documentation

This directory contains the implementation contracts for the
`miku-confluence` CLI.

## Phase 0 contracts

Read in this order:

1. [CLI contract](cli-contract.md) — commands, JSON envelopes, diagnostics,
   streams, permissions, and exit codes
2. [API v2 operation model](api-v2-operation-model.md) — OpenAPI provenance,
   faithful-operation rules, policy overlay, and pagination ownership
3. [Confluence REST API v2 mapping](confluence-rest-v2-mapping.md) — exact
   initial operation IDs, paths, parameters, scopes, and reviewed divergences
4. [Snapshot format](snapshot-format.md) — `page.export-subtree` input,
   page-ID-based filesystem layout, completeness, and deterministic ordering
5. [Security and authentication](security-and-auth.md) — environment,
   credentials, redaction, redirects, limits, and filesystem safety
6. [miku-soft reference](miku-soft-reference.md) — product boundary,
   architecture, sibling references, repository shape, and quality gates

Machine-readable contract schemas are in [`schemas/`](schemas/). Minimal
implementation-independent examples are in
[`test/fixtures/contracts/`](../test/fixtures/contracts/).

## Scope boundary

These documents define the CLI, Product Core, Confluence REST API v2 adapter,
Workflow, runtime, and distribution artifacts. Agent Skills and MCP are
separate future products and are not part of the initial implementation.
