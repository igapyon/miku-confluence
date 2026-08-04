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
miku-confluence config init
miku-confluence operations list
miku-confluence operations describe <operation>
miku-confluence call <operation> [--input <file|->]
    [--allow <permissions>] [--dry-run]
    [--confirm-destructive] [--verbose]
```

### `--version`

Writes one plain-text line to stdout.

```text
miku-confluence <semantic-version>
```

It performs no configuration read and no network access.

### `--help` and `-h`

Writes plain-text usage to stdout. It performs no configuration read and no
network access.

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

## Permissions and future writes

Permissions are `READ`, `CREATE`, `UPDATE`, and `DELETE`.

- Initial operations require only `READ`.
- The environment maximum defaults to `READ`.
- `--allow` defaults to `READ` and cannot exceed the environment maximum.
- A future write must be allowed by both boundaries.
- `--dry-run` validates and returns a sanitized request plan without resolving
  credentials or making a network or filesystem mutation.
- A future destructive operation additionally requires
  `--confirm-destructive`.

The initial read-only milestone must implement the gate structure even though
its catalog contains no write operation.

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
