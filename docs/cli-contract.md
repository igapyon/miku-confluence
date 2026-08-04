# miku-confluence CLI Contract v1

## Purpose

This document defines the stable command, stream, JSON envelope, diagnostic,
and exit-code contract for the `miku-confluence` Node.js CLI.

The CLI is the product boundary of this repository. Agent Skills, MCP, Jira,
and Web UI integrations are outside this contract.

## Commands

```text
miku-confluence --version
miku-confluence --help
miku-confluence -h
miku-confluence config [--help|-h]
miku-confluence config init [--help|-h]
miku-confluence operations [--help|-h]
miku-confluence operations list [--summary]
miku-confluence operations describe <operation>
miku-confluence call <operation> [--input <file|->]
    [--allow <permissions>] [--dry-run]
    [--confirm-destructive] [--verbose]
```

### `--version`

Writes one plain-text line to stdout.

```text
<semantic-version>
```

It performs no configuration read and no network access.

### `--help` and `-h`

Writes plain-text usage to stdout. It performs no configuration read and no
network access.

The root help includes an AI-agent-safe discovery sequence: list the compact
operation catalog, describe the selected operation, dry-run it, then obtain
explicit human approval before a real create, update, or delete operation.

`config --help`, `config init --help`, `operations --help`,
`operations list --help`, `operations describe --help`, `call --help`, and
`call <operation> --help` provide the relevant local command guidance with no
configuration read or network access.

### `config init`

Writes one JSON result envelope and has no network access or credential read.
It attempts to create a values-empty `.env` template in the current working
directory with create-exclusive filesystem semantics and mode `0600`. The
template contains the three required environment-variable names and a reminder
that the caller must run `source .env` explicitly.

When `.env` already exists (including as a symbolic link), the command leaves
it untouched and returns `success: true` with `created: false`. It never reads,
loads, merges, overwrites, or prints existing `.env` content. A filesystem
creation failure returns a JSON failure envelope.

### `operations list`

Writes a JSON catalog containing every operation with a reviewed policy record,
including `planned`, `implemented`, and `excluded` entries. OpenAPI operations
without a reviewed policy are not public catalog entries. Entries are sorted
lexicographically by operation name.

Each entry contains at least:

- `name`
- `kind`: `api` or `workflow`
- `description`
- `coverage`: `planned`, `implemented`, or `excluded`
- `executable`: true only when coverage is `implemented`
- `mutationClass`
- `requiredPermission`
- `supportsDryRun`
- `requiresConfirmation`
- API operations: `operationId`, method, path template, scope, deprecation and
  experimental state

It performs no configuration read and no network access.

`operations list --summary` returns the same operations in the same order with
`view: "summary"`, but omits input schemas, API source parameters, response
metadata, and exclusion details. Each summary retains the name, kind,
description, coverage, executability, mutation class, required permission,
dry-run support, and confirmation requirement. It is intended for compact
agent discovery; use `operations describe <operation>` before forming input.

### `operations describe <operation>`

Writes the complete catalog entry and input JSON Schema, when one exists, for
one reviewed operation. Planned and excluded entries remain inspectable so
coverage decisions and source mappings can be reviewed. An unknown operation
is a usage failure.

It performs no configuration read and no network access.

### `call <operation>`

Reads exactly one UTF-8 JSON object, validates it against the operation
contract and policy, and either performs the operation or returns a dry-run
plan.

`--input -` reads stdin and is the default. A file path reads that file. The
input source must be specified at most once. Empty input, multiple JSON values,
arrays, scalars, duplicate CLI options, unknown options, and extra positional
arguments are invalid usage.

Only an operation whose coverage is `implemented` can be called. Calling a
known `planned` or `excluded` operation returns `OPERATION_NOT_IMPLEMENTED` as
an input/usage failure without reading configuration, resolving credentials,
accessing the network, or mutating the filesystem.

`snapshot.export-markdown` is an implemented offline Workflow. It accepts a
finalized API snapshot directory and a new output directory. Unlike
`page.export-subtree`, it does not resolve environment configuration, access
credentials, or contact Confluence. Its `READ` permission records that it reads
the caller-selected local snapshot.

`snapshot.prepare-import` is also an implemented local-only Workflow. It
accepts a complete, pinned-API Storage snapshot, its root page ID, and fixed
target space/parent IDs, then writes a new immutable import-plan directory.
It neither resolves configuration nor contacts Confluence. `snapshot.apply-import`
is the paired guarded create Workflow: it validates a reviewed immutable plan,
then creates the root and descendants in source traversal order.

`page.inspect-markdown-preservation` is an implemented local-only Workflow.
It accepts a complete snapshot page, an exported `page.md` with its adjacent
digest-bound v4 attribute sidecar, and an explicit preservation profile. It
produces a deterministic block-mapping report and preservation ledger; it does
not read configuration, load credentials, generate candidate Storage XML,
create an update plan, or contact the connected Confluence site.

`page.prepare-markdown-update` also accepts the explicit preservation profile
`miku-confluence.markdown-preservation/v1`. It is a local review mode: it can
generate a candidate Storage artifact for the small typed presentation subset,
but writes a distinct preserving plan with `applyEligible: false`. The current
`page.apply-markdown-update` rejects that plan schema, so this mode makes no
Confluence request.

Phase 22.2d adds an adapter-internal fake-port test only. It consumes the same
immutable preserving review plan, checks every artifact digest, executes
pre-read → one fake PUT → post-read, and writes an accepted Storage artifact
plus an opaque-extension postcondition record. The fixed normalization rule is
`xml-serializer-exact/v1`: every expected fragment must remain at its reviewed
top-level candidate location, with no missing or duplicate digest. This helper
is not exported by the runtime or wired to the CLI; the public apply command
continues to reject preserving plans and cannot make a live request from them.

## Streams

### stdout

Except for `--help` and `--version`, stdout contains exactly one JSON document
followed by one LF. Progress, debug text, and verbose events must not be mixed
into stdout.

Expected API, validation, configuration, safety, and filesystem failures use a
JSON envelope whenever request parsing progressed far enough to identify the
operation.

### stderr

stderr is reserved for:

- CLI usage and malformed-JSON messages when no result envelope is available
- unexpected runtime failures
- opt-in safe access events from `--verbose`

Each verbose event is one line whose prefix is exactly `verbose: ` followed by
one compact JSON object. Verbose output uses an allowlist and never contains a
request body, response body, page body, attachment content, email address,
token, Authorization header, Cookie, or complete URL query.

## Permissions and guarded writes

Permissions are `READ`, `CREATE`, `UPDATE`, and `DELETE`.

- Read-only operations require `READ`; `api.v2.updatePage` and
  `page.apply-markdown-update` require `UPDATE`; `api.v2.createPage` and
  `page.apply-markdown-create` require `CREATE`.
- The environment maximum defaults to `READ`.
- `--allow` defaults to `READ` and cannot exceed the environment maximum.
- A write must be allowed by both boundaries.
- `--dry-run` validates and returns a sanitized request plan without resolving
  credentials or making a network or filesystem mutation.
- `api.v2.updatePage` additionally requires `--confirm-destructive` for an
  actual request. Its `--dry-run` still requires `--allow UPDATE`, but never
  resolves configuration or contacts Confluence.
- `page.apply-markdown-update` requires both `--confirm-destructive` and an
  `expectedPlanDigest` that exactly equals the immutable plan. Its dry-run
  needs `--allow UPDATE`, but does not read the plan, credentials, or network.
- `api.v2.createPage` additionally requires `--confirm-destructive` for an
  actual request. Its `--dry-run` requires `--allow CREATE`, but never resolves
  configuration or contacts Confluence.
- `page.apply-markdown-create` requires both `--confirm-destructive` and an
  `expectedPlanDigest` that exactly equals the immutable create plan. Its
  dry-run needs `--allow CREATE`, but does not read the plan, credentials, or
  network.
- `snapshot.apply-import` requires both `--confirm-destructive` and an
  `expectedPlanDigest` that exactly equals the immutable import plan. Its
  dry-run needs `--allow CREATE`, but does not read the plan, credentials, or
  network.

The same gate structure applies to every future mutation class; no operation
may treat a local permission as a substitute for confirmation.

## API operation input

An API v2 faithful operation uses OpenAPI parameter locations.

```json
{
  "path": {
    "id": "123456789"
  },
  "query": {
    "body-format": "storage"
  }
}
```

`api.v2.updatePage` also accepts the registered JSON `body` location. Its
official request body requires `id`, `status`, `title`, `body`, and `version`:

```json
{
  "path": { "id": "123" },
  "body": {
    "id": "123",
    "status": "current",
    "title": "Reviewed title",
    "body": { "representation": "storage", "value": "<p>...</p>" },
    "version": { "number": 2 }
  }
}
```

Its dry-run reports only the method, sanitized path, JSON content type, and
successful schema validation. It never echoes the candidate request body.

`api.v2.createPage` accepts a registered JSON `body`; its official request body
requires `spaceId`. The reviewed child-page profile fixes `parentId`, `status`,
`title`, and a Storage body in its plan:

```json
{
  "body": {
    "spaceId": "456",
    "parentId": "123",
    "status": "current",
    "title": "Reviewed child page",
    "body": { "representation": "storage", "value": "<p>...</p>" }
  }
}
```

Its dry-run reports only `POST`, a sanitized relative path, JSON content type,
and schema validation. It never echoes the candidate request body.

## Reviewed Markdown apply workflow

`page.apply-markdown-update` receives an already-created plan directory, the
reviewed plan digest, and a new attempt directory:

```json
{
  "planDirectory": "prepared-update",
  "expectedPlanDigest": "<the exact update-plan.json planDigest.value>",
  "attemptDirectory": "update-attempt"
}
```

The normal command requires `--allow UPDATE --confirm-destructive`. It verifies
the plan digest and every referenced artifact before configuration or network
access. For an `update` action it then re-reads the page with storage, compares
page ID/version/base Storage digest, sends exactly one PUT, and re-reads the
page for postconditions. A `no-op` makes zero remote requests; a `blocked`
plan, a changed plan, or a conflict never sends PUT. `attemptDirectory` must
not already exist and contains `attempt.json` plus any safe review artifacts.

## Markdown preservation inspection workflow

`page.inspect-markdown-preservation` requires call-level `--allow READ` and a
new output directory:

```json
{
  "snapshotDirectory": "snapshot",
  "pageId": "229480",
  "workingMarkdownPath": "markdown/pages/229480/page.md",
  "preservationProfile": "miku-confluence.markdown-preservation/v1",
  "outputDirectory": "preservation-inspection"
}
```

Its `--dry-run` validates only the input envelope. A normal inspection validates
the page/title/version/Storage provenance, front matter digest, sidecar digest,
and sidecar v4 block-map, inline-range, and opaque-fragment integrity before atomically writing:

```text
preservation-inspection/
├── preservation-inspection.json
└── artifacts/
    ├── block-mapping.json
    ├── preservation-ledger.json
    └── diagnostics.json
```

It never writes candidate Storage or performs a remote request. `writeEligible`
is always `false` in this phase. A mapping ambiguity, sidecar mismatch, deleted
annotated block, incompatible block kind, or unverified opaque identifier is a
blocking diagnostic; output artifacts remain available for review.

## Preserving Markdown update review workflow

Use the existing prepare operation with an explicit profile:

```json
{
  "snapshotDirectory": "snapshot",
  "pageId": "229480",
  "workingMarkdownPath": "markdown/pages/229480/page.md",
  "preservationProfile": "miku-confluence.markdown-preservation/v1",
  "outputDirectory": "prepared-preserving-update"
}
```

The command validates the complete snapshot, front matter, v4 sidecar, and a
fresh block map; it does not trust an older inspection directory. In Phase
22.2b-1 it can reconstruct only direct top-level `text-align` and
`margin-left` on unchanged-kind `p` or `h1`–`h6` blocks. Values are parsed by a
small typed CSS subset. Phase 22.2b-2 additionally reconstructs typed
`color`, `background-color`, `font-size`, and `data-font-size` only when a
unique mapped parent and one exact generated inline range prove the boundary.
Unknown, duplicate, conflicting, nested, repeated, range-crossing, or
unsupported presentation declarations block the plan instead of being copied.
An unchanged top-level `confluence-extension` is removed from the ordinary
Markdown profile only after its fixed three-field grammar, sidecar fragment
digest, source Storage serialization, and mapped placement agree. The exact
fragment is then reinserted into the local candidate. A missing, duplicate,
unknown, or changed extension emits `PRESERVATION_EXTENSION_CHANGED` and blocks
the plan.

When the visible Markdown is a no-op, the candidate is the exact source
Storage bytes. For an edited document the output has candidate Storage,
Markdown preview, block mapping, preservation ledger, candidate-preservation
record, diagnostics, and an immutable `update-plan.json`. An eligible local
candidate has `action: "review"`; it still has `applyEligible: false` and no
request section. A blocked review may retain safe artifacts for inspection.

## Reviewed Markdown create workflow

`page.prepare-markdown-create` is local-only and prepares one child page from
a regular Markdown file. It requires decimal `spaceId` and `parentPageId`, a
non-empty single-line `title`, and new output directory:

```json
{
  "spaceId": "456",
  "parentPageId": "123",
  "title": "Reviewed child page",
  "workingMarkdownPath": "working/new-page.md",
  "outputDirectory": "prepared-create"
}
```

The Markdown H1 must equal `title`. The operation creates an immutable
`create-plan.json`, canonical candidate Storage XML, Markdown preview,
equivalence record, and diagnostics without reading configuration or contacting
the tenant (接続先Confluenceサイト). It deliberately does not expose Confluence's
root-level creation option; every reviewed create has a fixed parent page.

`page.apply-markdown-create` receives that plan, its exact digest, and a new
attempt directory:

```json
{
  "planDirectory": "prepared-create",
  "expectedPlanDigest": "<the exact create-plan.json planDigest.value>",
  "attemptDirectory": "create-attempt"
}
```

The normal command requires `--allow CREATE --confirm-destructive`. It verifies
the plan digest and every referenced artifact before configuration or network
access. For an eligible `create` action it sends exactly one POST, then re-reads
the returned page ID with Storage XML. The result succeeds only when the
re-read title and Markdown/Storage postcondition are structurally equivalent.
POST failure, a missing returned ID, failed re-read, or divergence is
`unresolved`; it is never retried or merged. A blocked plan makes zero remote
requests. `attemptDirectory` must not already exist and contains `attempt.json`
plus any accepted-storage, Markdown, and postcondition artifacts.

## Reviewed Storage snapshot import workflow

`snapshot.prepare-import` is local-only. It receives a complete
`page.export-subtree` snapshot, the included source root page ID, fixed target
space/parent IDs, and a new output directory:

```json
{
  "snapshotDirectory": "source-export",
  "sourceRootPageId": "100",
  "targetSpaceId": "456",
  "targetParentPageId": "900",
  "outputDirectory": "prepared-import"
}
```

It accepts only a complete snapshot created from the current pinned v2 OpenAPI
source, with matching API page bodies and Storage artifacts. Import v1 rejects
attachment artifacts and Storage page/attachment references because it cannot
yet remap them. It writes `snapshot-import-plan.json` and digest-bound source
artifacts without reading configuration or contacting the tenant
(接続先Confluenceサイト).

`snapshot.apply-import` receives that plan, its exact digest, and a new attempt
directory:

```json
{
  "planDirectory": "prepared-import",
  "expectedPlanDigest": "<the exact snapshot-import-plan.json planDigest.value>",
  "attemptDirectory": "import-attempt"
}
```

The normal command requires `--allow CREATE --confirm-destructive`. It creates
the source root below the target parent, then each descendant below the mapped
new parent, in reviewed source traversal order. Each POST is followed by one
Storage re-read and must return the reviewed title and byte-identical Storage
XML. It never updates, deletes, retries, merges, or rolls back pages. A failed
later page leaves a `partial` attempt with the mapping for already-created
pages; the CLI makes no inference about uncertain POST results. See
[snapshot-import-format.md](snapshot-import-format.md) for the artifacts.

Allowed top-level properties are `path`, `query`, and `body`, subject to the
selected operation. Unknown properties and unknown parameters are errors.
Callers cannot supply an arbitrary URL, method, or header.

## API success envelope

```json
{
  "schemaVersion": 1,
  "operation": "api.v2.getPageById",
  "kind": "api",
  "success": true,
  "api": {
    "version": "v2",
    "operationId": "getPageById",
    "method": "GET",
    "pathTemplate": "/pages/{id}"
  },
  "response": {
    "status": 200,
    "headers": {},
    "body": {}
  },
  "diagnostics": []
}
```

`response.body` preserves the API JSON structure, unknown fields, and numeric
lexemes. The implementation must not use native-number-only parsing where an
OpenAPI `int64` value could lose precision.

Only reviewed safe response headers may appear. Header names in the envelope
use lower camel case:

- `link`
- `retryAfter`
- `requestId`
- `atlTraceId`
- documented rate-limit headers when later added to the allowlist

## API failure envelope

```json
{
  "schemaVersion": 1,
  "operation": "api.v2.getPageById",
  "kind": "api",
  "success": false,
  "api": {
    "version": "v2",
    "operationId": "getPageById",
    "method": "GET",
    "pathTemplate": "/pages/{id}"
  },
  "response": {
    "status": 404,
    "headers": {},
    "body": {}
  },
  "diagnostics": [
    {
      "severity": "error",
      "code": "HTTP_ERROR",
      "message": "Confluence API request failed.",
      "operation": "api.v2.getPageById",
      "httpStatus": 404,
      "retryable": false
    }
  ]
}
```

If no HTTP response was received, `response` is omitted. API error bodies are
returned as caller-requested response data, but verbose output and diagnostic
messages must not copy their complete content.

## Workflow success envelope

```json
{
  "schemaVersion": 1,
  "operation": "page.export-subtree",
  "kind": "workflow",
  "success": true,
  "result": {
    "outputDirectory": "workplace/export-100",
    "rootPageId": "100",
    "complete": true,
    "counts": {
      "pagesDiscovered": 1,
      "pagesWritten": 1,
      "attachmentsDiscovered": 0,
      "attachmentsWritten": 0,
      "attachmentBytesWritten": 0,
      "apiRequests": 2
    }
  },
  "diagnostics": []
}
```

## Partial Workflow envelope

A finalized partial snapshot is not a successful operation. It returns
`success: false`, retains the useful result path and counts, sets
`result.complete: false`, and returns at least one error diagnostic.

```json
{
  "schemaVersion": 1,
  "operation": "page.export-subtree",
  "kind": "workflow",
  "success": false,
  "result": {
    "outputDirectory": "workplace/export-100",
    "rootPageId": "100",
    "complete": false,
    "counts": {
      "pagesDiscovered": 2,
      "pagesWritten": 1,
      "attachmentsDiscovered": 0,
      "attachmentsWritten": 0,
      "attachmentBytesWritten": 0,
      "apiRequests": 4
    }
  },
  "diagnostics": [
    {
      "severity": "error",
      "code": "PARTIAL_SNAPSHOT",
      "message": "The snapshot is incomplete."
    }
  ]
}
```

## Snapshot-to-Markdown Workflow envelope

```json
{
  "schemaVersion": 1,
  "operation": "snapshot.export-markdown",
  "kind": "workflow",
  "success": true,
  "result": {
    "inputDirectory": "workplace/export-100",
    "outputDirectory": "workplace/export-100-markdown",
    "complete": true,
    "counts": {
      "pagesConverted": 1,
      "pagesWithWarnings": 0,
      "attachmentsCopied": 0
    }
  },
  "diagnostics": []
}
```

The full derived-artifact and storage-fallback contract is in
[Snapshot-to-Markdown Format](markdown-export-format.md).

## Dry-run envelope

Dry-run uses the selected operation's normal envelope with `success: true`,
`dryRun: true`, no `response`, and a sanitized `request` or `plan`. It must not
include credential-derived headers.

## Diagnostics

Diagnostic shape:

```json
{
  "severity": "warning",
  "code": "UNSUPPORTED_CHILD_CONTENT_TYPE",
  "message": "A non-page child was excluded from the page-only subtree.",
  "operation": "page.export-subtree",
  "pageId": "100",
  "retryable": false
}
```

Required properties are `severity`, `code`, and `message`. Optional safe
properties are:

- `path`: JSON input path or repository-relative artifact path
- `operation`
- `pageId`
- `attachmentId`
- `httpStatus`
- `retryable`

Initial diagnostic codes:

- `INVALID_INPUT`
- `UNKNOWN_OPERATION`
- `OPERATION_NOT_IMPLEMENTED`
- `CONFIGURATION_ERROR`
- `AUTHENTICATION_ERROR`
- `ACCESS_PERMISSION_REQUIRED`
- `PERMISSION_REQUIRED`
- `CONFIRMATION_REQUIRED`
- `NETWORK_ERROR`
- `TIMEOUT`
- `HTTP_ERROR`
- `INVALID_API_RESPONSE`
- `INVALID_PAGINATION_LINK`
- `INVALID_ATTACHMENT_DOWNLOAD_LINK`
- `PAGINATION_CYCLE`
- `DUPLICATE_PAGE_ID`
- `DUPLICATE_ATTACHMENT_ID`
- `PAGE_CYCLE`
- `LIMIT_EXCEEDED`
- `OUTPUT_EXISTS`
- `UNSAFE_OUTPUT_PATH`
- `FILESYSTEM_ERROR`
- `UNSUPPORTED_CHILD_CONTENT_TYPE`
- `PARTIAL_SNAPSHOT`
- `UNEXPECTED_ERROR`
- `INVALID_SNAPSHOT`
- `INVALID_ATTACHMENT_ARTIFACT`
- `UNRESOLVED_PAGE_REFERENCE`
- `UNRESOLVED_ATTACHMENT_REFERENCE`
- `UNSUPPORTED_STORAGE_NODE`
- `INVALID_UPDATE_PLAN`
- `PLAN_DIGEST_MISMATCH`
- `PLAN_ARTIFACT_MISMATCH`
- `PLAN_NOT_APPLY_ELIGIBLE`
- `VERSION_CONFLICT`
- `BASE_STORAGE_CONFLICT`
- `POSTCONDITION_DIVERGENCE`

Diagnostic messages are stable summaries, not raw exception dumps. Stack
traces are never part of normal stdout.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | metadata command or operation completed with `success: true` |
| `1` | parsed operation failed, remote call failed, or snapshot is partial |
| `2` | invalid CLI usage, malformed JSON, unknown operation, or input-schema failure |
| `3` | unexpected runtime failure |

For exit codes 0 and 1, stdout always contains the operation envelope. For
exit code 2, an envelope is written when an operation was resolved; otherwise
stderr is authoritative. Exit code 3 may have no stdout.

## Determinism

- Catalog entries are sorted by operation name.
- Diagnostics preserve occurrence order unless a contract defines a stable
  resource sort.
- JSON uses two-space indentation and LF in generated files and metadata
  commands.
- API response object key order is not a semantic contract.
- Snapshot path and array ordering are defined in
  [snapshot-format.md](snapshot-format.md).
