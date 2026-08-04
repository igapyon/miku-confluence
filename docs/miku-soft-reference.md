# miku-soft Reference for miku-confluence

## Purpose

This document records which miku-soft conventions and sibling implementations
inform `miku-confluence`, and which product-specific decisions take precedence.

It is a development record, not a copy of another repository's implementation.

## Product classification

`miku-confluence` is a miku-soft 10 main application with a CLI-only initial
surface.

This repository owns:

- TypeScript / Node.js CLI
- Product Core and importable runtime
- Confluence REST API v2 operation catalog and adapter
- reviewed access policy
- product Workflows such as `page.export-subtree` and
  `snapshot.export-markdown`
- filesystem snapshot format
- tests, bundles and source archive

It does not own:

- `miku-confluence-skills`
- Agent Skill activation, prompt and usage guidance
- MCP server transport
- Jira integration
- Web UI

Those may consume this product later but are not implemented here.

## Canonical source and derived representations

The canonical remote source is the Confluence Cloud REST API v2 response. For
page body preservation, `body.storage.value` is the canonical exported body.

The primary artifact is the API v2 filesystem snapshot. The implemented
`snapshot.export-markdown` Workflow produces a derived Markdown representation
from that snapshot without contacting Confluence. The snapshot remains
canonical.

This follows the miku main-application rule to identify the semantic center and
not confuse a convenient derived view with the canonical source.

## Checked sibling references

### `../miku-readfile`

Checked local package version: `0.5.0`.

Adopt:

- small Node CLI with strict stream separation
- Product Core callable independently from CLI
- expected failures as structured diagnostics
- exit codes 0, 1, 2 and 3
- strict input validation
- explicit resource limits and filesystem boundaries
- TypeScript source, declarations and a single CLI bundle
- `workplace/.gitkeep` with ignored local contents
- unit, fixture, golden and bundle smoke tests

Do not copy:

- file-reader-specific request model
- encoding and line-range logic
- assumption that the product is fully local; Confluence access is inherently
  networked

### `../backlog-api`

Checked local package version: `0.6.0`.

Adopt:

- operation catalog and `operations list/describe` style discovery
- one generic operation runner instead of duplicated CLI handlers
- CLI/runtime separation
- environment maximum plus call-level permission gate
- dry-run without credential resolution
- destructive confirmation as an independent gate
- opt-in structured verbose events on stderr
- allowlisted identifiers and transport metadata in verbose output
- source-operation traceability and committed generated mapping
- Node.js 22+, ESM, strict TypeScript and esbuild-style bundles

Adapt:

- Backlog wraps an existing handler library; miku-confluence uses Atlassian's
  OpenAPI as its source and owns the HTTP adapter
- Confluence API bodies remain faithful response data rather than going through
  GraphQL-style field selection
- cursor pagination is exposed as one request in the API layer and composed in
  Workflows
- attachment binaries require streaming and filesystem-specific safety

Do not copy:

- Backlog operation names and resource identifiers
- Backlog organization selection
- upstream MCP handler dependencies
- field-selection behavior

## Architecture

```text
CLI
  -> Product Core
      -> operation catalog
      -> reviewed policy
      -> API v2 faithful executor
          -> Confluence REST API v2 Adapter
      -> Workflow executor
          -> API v2 faithful operations
          -> filesystem snapshot writer
```

Rules:

- CLI handles argv, stdin, stdout, stderr and exit status only
- Core contracts do not depend on `process` globals
- network and filesystem ports are injectable
- API operations do not know snapshot layout
- Workflows do not assemble raw endpoint paths
- filesystem writer does not know authentication or HTTP
- runtime exports catalog inspection and operation execution

## Repository shape

```text
src/                 TypeScript product source
test/                unit, integration, fixtures and golden contracts
scripts/             deterministic build and explicit maintenance scripts
docs/                public and developer contracts
workplace/           ignored local outputs; only .gitkeep is tracked
dist/                generated TypeScript/runtime output
bundle/              generated distributable bundles
release-assets/      generated release artifacts
```

Generated output is not edited by hand. Standard tests do not recurse into
`workplace/`.

## Runtime and distribution

Baseline:

- Node.js 22 or later
- ESM
- strict TypeScript with NodeNext resolution
- `noUncheckedIndexedAccess`
- `exactOptionalPropertyTypes`
- declarations and source maps for runtime output
- importable runtime bundle
- executable CLI bundle
- source archive

Expected command families once scaffolded:

```text
npm run typecheck
npm test
npm run build
npm run build:cli-bundle
npm run build:runtime
npm run smoke:bundle
npm run pack:check
```

Normal build and test are offline. OpenAPI refresh is an explicit networked
maintenance command and its generated diff is reviewed before commit.

## Dependency policy

Use Node built-ins for HTTP, streams, hashing, paths and filesystem operations.

External dependencies are justified when they reduce specification or security
risk. A lossless JSON parser/serializer is justified because OpenAPI contains
`int64` values that native JavaScript number parsing can corrupt. Runtime
schema validation and JSON Schema generation may use one shared schema library
when it prevents catalog and execution rules from drifting.

Do not delegate these product meanings to dependencies:

- operation policy and permissions
- diagnostics and redaction
- subtree definition and traversal ordering
- snapshot schema and completeness
- output path and finalization safety

## Quality gates

- same input and fake API responses produce the same relative artifact paths
  and semantic JSON
- unknown API fields survive the faithful layer and snapshot
- unsupported or omitted content is visible in diagnostics
- credentials are absent from stdout, stderr, artifacts and fixtures
- normal tests use no tenant (connected Confluence site) and no network
- bundles exercise the same Product Core as source tests
- README and docs distinguish CLI from future Skills/MCP products
