# Confluence REST API v2 Operation Model

## Purpose

This document defines how `miku-confluence` turns the current Confluence Cloud
REST API v2 OpenAPI document into safe, traceable CLI operations.

The intent is faithful API access, not an arbitrary HTTP client. The API layer
preserves one official operation per call. Product workflows compose those
operations without hiding or changing their meaning.

## Source snapshot

Checked on 2026-08-03:

| Field | Value |
| --- | --- |
| Source | `https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json` |
| Retrieved at | `2026-08-03T13:38:49Z` |
| OpenAPI | `3.0.3` |
| `info.version` | `2.0.0` |
| SHA-256 | `c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5` |
| Server template | `https://{your-domain}/wiki/api/v2` |

The source URL is mutable. The digest, generated metadata, and reviewed diff
identify the exact document used for an implementation revision.

## Operation namespaces

### API faithful operations

Canonical name:

```text
api.v2.<official-operationId>
```

Examples:

- `api.v2.getPageById`
- `api.v2.getPageDirectChildren`
- `api.v2.getPageAttachments`
- `api.v2.getAttachmentById`

One invocation performs exactly one HTTP request. List operations return one
cursor page. The CLI never silently follows pagination for an API faithful
operation.

### Product workflows

Workflow names are owned by miku-confluence and do not claim to be Atlassian
operation IDs.

Initial workflow:

```text
page.export-subtree
```

It composes API faithful operations, a bounded cursor iterator, traversal, and
filesystem output.

## Generated metadata

The explicit OpenAPI maintenance command generates deterministic metadata for
each source operation:

- official `operationId`
- tag and summary
- HTTP method
- path template relative to `/wiki/api/v2`
- path, query, header and body schemas
- response status and body schemas
- OAuth scopes and Connect scope
- deprecated and `x-experimental` state
- source digest

Generated metadata does not authorize execution.

## Reviewed policy overlay

Every executable operation requires a hand-reviewed policy record:

```json
{
  "operation": "api.v2.getPageById",
  "coverage": "implemented",
  "mutationClass": "read",
  "requiredPermission": "READ",
  "requiresConfirmation": false,
  "safeResponseHeaders": ["link", "retry-after", "x-request-id", "atl-traceid"],
  "deprecated": false,
  "experimental": false
}
```

Coverage states:

- `implemented`: catalogued and executable
- `planned`: known and intentionally not executable yet
- `excluded`: intentionally unavailable with a documented reason

No policy record means absent from the public catalog and not executable.
Reviewed `planned` and `excluded` operations remain discoverable but cannot be
called. OpenAPI generation must never make a write, delete, experimental,
deprecated, app-only, or new operation callable without review.

## Input mapping

The input object mirrors OpenAPI parameter locations:

```json
{
  "path": {},
  "query": {},
  "body": {}
}
```

Rules:

- only locations present on the selected operation are allowed
- missing required parameters are errors
- unknown location properties and unknown parameters are errors
- path values are encoded as one path segment
- query scalar values use their JSON scalar representation
- query arrays use repeated parameters in source order
- omitted optional values remain omitted; OpenAPI defaults are documented but
  not injected into the request
- `null` is allowed only where the source schema is nullable
- the request body content type is selected from the operation contract; the
  initial operations have no request body
- users cannot add headers, alter the method, or replace the URL

Example array encoding:

```json
{
  "path": { "id": "123" },
  "query": { "status": ["current", "archived"] }
}
```

```text
?status=current&status=archived
```

## Identifier and integer policy

The current OpenAPI models some path IDs as `integer`/`int64`, while API
response IDs are strings. Initial page and attachment identifiers are accepted
as decimal strings and are never converted to JavaScript `number`.

- page ID pattern: `^[0-9]+$`
- attachment ID pattern: `^(att)?[0-9]+$`
- empty, signed, decimal, exponent, whitespace, slash and encoded-slash forms
  are rejected

This is a reviewed interoperability override and is shown by
`operations describe`.

Response JSON parsing and serialization must preserve numeric lexemes beyond
`Number.MAX_SAFE_INTEGER`. Use a lossless JSON implementation or an equivalent
token-preserving mechanism. Native `JSON.parse` followed by `JSON.stringify`
is insufficient as the sole API-body pipeline.

## Response mapping

The CLI wraps transport metadata around the API response but does not project
the body into a local DTO.

- preserve unknown response fields
- preserve array order
- preserve JSON scalar types and numeric lexemes
- map a 204 or empty body to `body: null`
- reject malformed JSON when JSON is required by the response contract
- expose only allowlisted response headers
- never expose request headers or credential material

An API 4xx or 5xx is `success: false`, but its status and parsed response body
remain available in the API envelope.

## Pagination

API faithful list operations perform one request and return the response body
and safe `Link` header unchanged.

Workflow pagination:

1. Prefer `Link` relation `next` when present.
2. Otherwise use response `_links.next`.
3. Resolve a relative next URL against the configured Confluence origin.
4. Require the same origin and a path under `/wiki/api/v2/`.
5. Require the next path to match the selected operation's collection path.
6. Track complete next URLs and opaque cursors to detect cycles.
7. Stop at configured request and collection-page limits.

Conflicting `Link` and `_links.next` values are an
`INVALID_PAGINATION_LINK` error; the Workflow does not guess.

## Dry-run

Dry-run validates the policy, input, path interpolation, query serialization,
permission gates, and Workflow output plan without resolving credentials,
performing HTTP, creating directories, or downloading attachments.

The result may expose method, path template, sanitized relative request path,
query parameter names, and planned artifact paths. It never exposes an
Authorization value or a fully credentialed request object.

## OpenAPI maintenance workflow

The maintenance command is explicit and networked. Normal build and test are
offline.

1. Download the official OpenAPI document to an ignored temporary location.
2. Validate OpenAPI version, title, server base, unique operation IDs, and
   required fields.
3. Record source URL, retrieval time, SHA-256 and `info.version`.
4. Generate normalized operation metadata and schemas.
5. Diff generated output against the repository.
6. Fail if an implemented operation disappeared or changed without a reviewed
   policy update.
7. Run catalog, schema and contract tests.

The full mutable OpenAPI source is not required during ordinary build. The
repository keeps the generated subset and provenance needed for reproducible
implementation and review.

## Initial coverage

| Operation | Coverage | Permission | Workflow use |
| --- | --- | --- | --- |
| `api.v2.getPageById` | implemented; Phase 3 | READ | page body and metadata |
| `api.v2.getPageDirectChildren` | implemented; Phase 3 | READ | subtree discovery |
| `api.v2.getPageAttachments` | implemented; Phase 3 | READ | attachment discovery |
| `api.v2.getAttachmentById` | implemented; Phase 3 | READ | full attachment metadata |
| `page.export-subtree` | implemented; Phase 4 | READ | bounded page-only filesystem snapshot |

The initial policy records were created as `planned` in Phase 1 and changed to
`implemented` in Phase 3 after faithful-request executor tests passed.
`page.export-subtree` became executable in Phase 4 for page-only snapshots and
in Phase 5 for attachment metadata and bounded binary export. Attachment links
are never a caller input and are not preserved in snapshot metadata.
