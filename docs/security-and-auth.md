# Security and Authentication Contract

## Scope

This document defines local configuration, authentication, permission,
redaction, network, filesystem, and resource-limit rules for the
`miku-confluence` CLI.

Phases 18 and 19 add reviewed update and create workflows on top of guarded
API-faithful write operations. The Workflows must not bypass these boundaries.

## Environment variables

| Variable | Required for API calls | Meaning |
| --- | --- | --- |
| `MIKU_CONFLUENCE_BASE_URL` | yes | Confluence Cloud origin, for example `https://example.atlassian.net` |
| `MIKU_CONFLUENCE_EMAIL` | yes for Basic auth | Atlassian account email |
| `MIKU_CONFLUENCE_API_TOKEN` | yes for Basic auth | Atlassian API token |
| `MIKU_CONFLUENCE_ALLOWED_PERMISSIONS` | no | maximum local permission set; default `READ` |

Metadata commands and dry-run do not require these variables.

The application does not read `.env` files itself, write credential values,
write shell profiles, prompt for credentials, or accept a token on the command
line or in operation JSON. The explicit `config init` command may create a
values-empty `.env` template when it does not already exist; it never loads or
overwrites that file.

## Base URL validation

`MIKU_CONFLUENCE_BASE_URL` must:

- parse as an absolute HTTPS URL
- contain a hostname
- contain no username or password
- contain no query or fragment
- have an empty path or `/`

The normalized origin is combined with `/wiki/api/v2`. A user cannot override
that API base through operation input.

HTTP is permitted only through an injected test transport; production
environment configuration rejects it.

## Basic authentication

For direct REST API use, the client creates:

```text
Authorization: Basic base64(<email>:<api-token>)
```

The value exists only in request-local memory. It must not appear in returned
request plans, access events, errors, snapshots, test snapshots, cache files,
or process arguments.

Basic auth is suitable for the initial local CLI and manual/script use. OAuth
2.0 (3LO) must be reconsidered before public integration-style distribution,
as recorded in `GOAL.md`.

The current direct-site adapter requires an Atlassian API token created without
scopes. Scoped API tokens use the separate Atlassian API gateway and are not
compatible with this adapter's `<site-origin>/wiki/api/v2` endpoint. See
[Atlassian API Token Setup](atlassian-api-token.md).

## Permission boundaries

`MIKU_CONFLUENCE_ALLOWED_PERMISSIONS` is a comma-separated set drawn from:

- `READ`
- `CREATE`
- `UPDATE`
- `DELETE`

Parsing is case-insensitive, whitespace is trimmed, duplicates are normalized,
and empty or unknown values are configuration errors. When unset, the value is
exactly `READ`.

The `--allow` CLI option is a request-local set with the same grammar and the
same default. An operation runs only when its required permission is present in
both sets.

`api.v2.updatePage` requires `--confirm-destructive` for an actual PUT.
Neither environment permission nor `--allow` substitutes for confirmation.
Its dry-run requires call-level `UPDATE` but resolves no credentials and makes
no network request.

`page.apply-markdown-update` additionally receives the exact immutable
`planDigest` as input. It verifies that digest and every artifact digest before
reading credentials. For an eligible update, the Workflow's internal re-reads
are pre/postconditions authorized by its `UPDATE` gate; callers do not grant a
separate free-form READ operation. A no-op or blocked plan never resolves
credentials or contacts the tenant (接続先Confluenceサイト).

`api.v2.createPage` requires `CREATE` at both permission boundaries and
`--confirm-destructive` for an actual POST. Its dry-run requires call-level
`CREATE` but resolves no credentials and makes no network request.

`page.prepare-markdown-create` is local-only and needs call-level `READ` only;
it never resolves environment configuration or reads credentials. Its immutable
plan fixes the space ID, parent page ID, title, current status, and candidate
Storage representation. `page.apply-markdown-create` additionally receives the
exact plan digest, validates it and all artifact digests before configuration,
then requires `CREATE` at both boundaries plus `--confirm-destructive` for an
eligible create. Its internal postcondition re-read is authorized by that
`CREATE` gate, rather than exposing an independent free-form READ operation.
A blocked plan makes no network request. POST failures, missing create IDs,
failed re-reads, and postcondition divergence are recorded as `unresolved`
without automatic retry or merge.

## Secret and personal-data redaction

Never emit:

- API token or any substring intentionally derived from it
- Authorization, Cookie, Set-Cookie, or proxy credential headers
- Basic-auth base64 value
- account email
- complete environment objects
- complete request headers
- signed attachment redirect query values

Safe verbose events may contain:

- operation name and official operation ID
- method and path template, not credentialed absolute URL
- page and attachment IDs
- cursor-page count, resource count and byte count
- duration and HTTP status
- safe response-header values explicitly allowlisted by policy
- outcome classification and stable diagnostic code

Error-message redaction runs before creating diagnostics and again before
writing stderr. Tests include literal canary email, token, Authorization and
signed-query values and assert that none survive.

## API request rules

- only registered operation method and path templates are callable
- path parameters are encoded as single segments
- query values are generated from validated OpenAPI parameters
- callers cannot provide arbitrary headers
- JSON requests use `Accept: application/json`; `api.v2.updatePage` also uses
  the registered `Content-Type: application/json`
- redirect mode is disabled for normal `/wiki/api/v2` requests
- no automatic retry occurs in v1
- a 429 response returns safe `Retry-After` metadata and fails the operation

## Pagination URL rules

A Workflow next link must:

- come from the current authenticated API response
- resolve to HTTPS
- match the configured Confluence origin
- remain under `/wiki/api/v2/`
- match the current collection operation path
- contain no URL userinfo

The iterator follows one next link at a time, tracks seen URLs and cursors, and
stops on cycles or limits. Authorization is supplied only after all checks.

## Attachment download redirects

Users cannot submit a download URL. The first URL must be the relative or
same-origin HTTPS download link returned by an authenticated attachment API
response.

Downloads use manual redirect handling:

1. Validate the initial link against the configured Confluence origin.
2. Send Authorization only to that origin.
3. Allow at most five redirects.
4. Require HTTPS and no URL userinfo on every redirect.
5. Never forward Authorization, Cookie, or other credential headers to a
   different origin.
6. Do not store redirect URLs or signed query values in diagnostics or
   metadata.

A cross-origin redirect may be followed only as the immediate redirect chain
from the trusted Confluence download response and only without credentials.

## Timeouts and resource limits

Initial defaults and hard ceilings:

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| `maxDepth` | 100 | 1000 |
| `maxPages` | 1000 | 10000 |
| `maxAttachments` | 5000 | 50000 |
| `maxAttachmentBytes` | 104857600 (100 MiB) | 1073741824 (1 GiB) |
| `maxTotalAttachmentBytes` | 1073741824 (1 GiB) | 10737418240 (10 GiB) |
| `maxApiRequests` | 10000 | 100000 |
| `maxCollectionPages` | 1000 | 10000 |
| `requestTimeoutMs` | 30000 | 300000 |
| `downloadTimeoutMs` | 120000 | 1800000 |

Callers may lower limits. Values above hard ceilings or below their legal
minimum are input errors. Limits are recorded in `export.json`.

The implementation checks byte limits while streaming and does not trust
Content-Length as the sole enforcement mechanism.

## Filesystem rules

For `page.export-subtree` and `snapshot.export-markdown`:

- output directory is explicit and has no implicit default
- the final path must not exist
- filesystem root, current user home, and current working directory itself are
  rejected as final targets
- the parent must exist and be a writable directory
- page and attachment IDs are validated before path construction
- page titles and attachment filenames never determine directories
- no `..`, absolute artifact path, drive-relative path, NUL, slash or backslash
  is accepted in generated path components
- symbolic-link surprises are checked at finalization boundaries
- cleanup targets only the process-owned staging directory
- no existing destination is deleted, emptied, or replaced in v1

For `snapshot.export-markdown`, the input snapshot root and its `pages/`
directory must be non-symbolic-link directories; every page and attachment
artifact opened by the converter must be a regular, non-symbolic-link file.
The workflow reads no environment variable and makes no network request. It
refuses source snapshots that are incomplete or whose required manifest, tree,
page JSON, or storage XML artifacts are unsafe or malformed.

Attachment bytes are streamed to a temporary file, counted and hashed, then
renamed into the attachment directory only after successful completion.

## Snapshot privacy

Page content and attachments may themselves be confidential. The CLI does not
upload, publish, commit, or index snapshot content. `snapshot.export-markdown`
reads only the caller-selected local snapshot to write its local derived view;
it does not contact an external service. The user selects output locations and
is responsible for their access control.

Snapshots contain no credential material added by miku-confluence. They may
contain author/account IDs and page content because those are part of the
requested API response. This distinction must be stated in README usage.

## Testing boundary

Normal tests use injected transports and in-process fake servers. They must not
read real credential environment variables and must fail if an unexpected
external connection is attempted.

An optional live read-only smoke command is separate, requires explicit user
execution, and never writes captured API response bodies into repository
fixtures or logs.

For the operator-facing setup and execution sequence, see
[Live Read-only Export Guide](live-readonly-export.md).
