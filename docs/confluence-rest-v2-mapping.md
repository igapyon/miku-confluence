# Confluence REST API v2 Mapping

## Checked source

This mapping was checked against the official Confluence Cloud REST API v2
OpenAPI document on 2026-08-03.

| Field | Value |
| --- | --- |
| Source | <https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json> |
| Retrieved at | `2026-08-03T13:38:49Z` |
| OpenAPI version | `3.0.3` |
| API `info.version` | `2.0.0` |
| SHA-256 | `c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5` |
| Server base | `https://{your-domain}/wiki/api/v2` |

The online document can change without the `info.version` changing. The source
digest and generated-operation diff are the compatibility anchors.

## Initial operation table

| CLI operation | Official operation ID | Method and v2 path | OAuth scope | Policy |
| --- | --- | --- | --- | --- |
| `api.v2.getPageById` | `getPageById` | `GET /pages/{id}` | `read:page:confluence` | READ, implemented; Phase 3 |
| `api.v2.getPageDirectChildren` | `getPageDirectChildren` | `GET /pages/{id}/direct-children` | `read:hierarchical-content:confluence` | READ, implemented; Phase 3 |
| `api.v2.getPageAttachments` | `getPageAttachments` | `GET /pages/{id}/attachments` | `read:attachment:confluence` | READ, implemented; Phase 3 |
| `api.v2.getAttachmentById` | `getAttachmentById` | `GET /attachments/{id}` | `read:attachment:confluence` | READ, implemented; Phase 3 |

All four also declare Basic auth and Connect `READ` in the checked OpenAPI.
None is deprecated or experimental in that source.

## `api.v2.getPageById`

### Source contract

- method: `GET`
- path: `/pages/{id}`
- success status: 200
- documented failures: 400, 401, 404

Path parameters:

| Name | Required | OpenAPI schema | CLI policy |
| --- | --- | --- | --- |
| `id` | yes | `integer`, `int64` | decimal string `^[0-9]+$` |

Query parameters:

- `body-format`: `storage`, `atlas_doc_format`, `view`, `export_view`,
  `anonymous_export_view`, `styled_view`, or `editor`
- `get-draft`: boolean, documented default false
- `status`: array of `current`, `archived`, `trashed`, `deleted`,
  `historical`, `draft`
- `version`: integer
- `include-labels`: boolean, documented default false
- `include-properties`: boolean, documented default false
- `include-operations`: boolean, documented default false
- `include-likes`: boolean, documented default false
- `include-versions`: boolean, documented default false
- `include-version`: boolean, documented default true
- `include-favorited-by-current-user-status`: boolean, documented default false
- `include-webresources`: boolean, documented default false
- `include-collaborators`: boolean, documented default false
- `include-direct-children`: boolean, documented default false

OpenAPI defaults are shown by `operations describe` but omitted values are not
injected into the HTTP request.

### Workflow use

```json
{
  "path": { "id": "<pageId>" },
  "query": { "body-format": "storage" }
}
```

Required snapshot fields are:

- `id`
- `title`
- `spaceId`
- `parentId`
- `position`
- `version`
- `body.storage.value`

The Workflow validates these consumed fields but saves the entire API body,
including unknown fields, as `page.api-v2.json`.

## `api.v2.getPageDirectChildren`

### Source contract

- method: `GET`
- path: `/pages/{id}/direct-children`
- success status: 200
- documented failures: 400, 401, 404
- paginated response: `results`, `_links.next`, and response `Link`

Parameters:

| Location | Name | Required | Schema |
| --- | --- | --- | --- |
| path | `id` | yes | OpenAPI int64; CLI decimal string |
| query | `cursor` | no | opaque string |
| query | `limit` | no | integer 1-250, documented default 25 |
| query | `sort` | no | documented string sort value |

The checked OpenAPI represents `sort` as a string with an unusual nested
`items` reference to `ContentSortOrder`. The reviewed override validates it as
one `ContentSortOrder` string. Relevant values include `child-position` and
`-child-position`.

Result entries contain:

- `id`: string
- `status`
- `title`
- `type`: hierarchical content type
- `spaceId`: string
- `childPosition`: nullable int32

### Workflow use

```json
{
  "path": { "id": "<pageId>" },
  "query": {
    "limit": 250,
    "sort": "child-position"
  }
}
```

The Phase 4 Workflow follows every safe cursor page, sorts page children by
`childPosition` (falling back to `position` for compatibility) and page ID, and
then traverses breadth-first. The subtree includes only results whose `type` is
`page`. Other hierarchical content is diagnosed and not traversed in snapshot
schema v1. Duplicate IDs and cycles finalize an explicitly incomplete
snapshot; the deprecated child-pages operation is never called.

### Deprecated endpoint

`GET /pages/{id}/children`, official operation ID `getChildPages`, is marked
`deprecated: true` in the checked OpenAPI. It is excluded and must have a test
proving that `page.export-subtree` never calls it.

## `api.v2.getPageAttachments`

### Source contract

- method: `GET`
- path: `/pages/{id}/attachments`
- success status: 200
- documented failures: 400, 401, 404
- paginated response: `results`, `_links.next`, and response `Link`

Parameters:

| Location | Name | Required | Schema |
| --- | --- | --- | --- |
| path | `id` | yes | OpenAPI int64; CLI decimal string |
| query | `sort` | no | `created-date`, `-created-date`, `modified-date`, `-modified-date` |
| query | `cursor` | no | opaque string |
| query | `status` | no | repeated `current`, `archived`, `trashed` |
| query | `mediaType` | no | string |
| query | `filename` | no | string |
| query | `limit` | no | integer 1-250, documented default 50 |

Attachment list entries may contain `id`, `status`, `title`, `pageId`,
`mediaType`, `fileId`, `fileSize`, `downloadLink`, version and `_links`.

### Workflow use

```json
{
  "path": { "id": "<pageId>" },
  "query": {
    "status": ["current"],
    "sort": "created-date",
    "limit": 250
  }
}
```

The Phase 5 Workflow retrieves attachment IDs from all safe cursor pages,
sorts them by `createdAt` and ID, and uses `getAttachmentById` for metadata.
The stored metadata preserves API fields except known download-link fields,
which are redacted before writing to prevent signed URL persistence.

## `api.v2.getAttachmentById`

### Source contract

- method: `GET`
- path: `/attachments/{id}`
- success status: 200
- documented failures: 400, 401, 404

Path `id` is a source-schema string matching `(att)?[0-9]+`.

Optional query parameters:

- `version`: integer
- `include-labels`: boolean, documented default false
- `include-properties`: boolean, documented default false
- `include-operations`: boolean, documented default false
- `include-versions`: boolean, documented default false
- `include-version`: boolean, documented default true
- `include-collaborators`: boolean, documented default false

The Workflow calls the operation with only the required path ID. It saves the
response body as `attachment.api-v2.json` after redacting known download-link
fields; API faithful CLI results themselves remain lossless and unredacted.

## Attachment binary download

The checked REST API v2 exposes download links in attachment metadata rather
than an ordinary full-binary operation in the initial mapping. Binary download
is therefore a Workflow transport capability, not an `api.v2.<operationId>`
operation.

The initial link must come from the authenticated API response. Redirect and
credential rules are defined in
[security-and-auth.md](security-and-auth.md#attachment-download-redirects).

## Pagination mapping

The official v2 model is cursor based:

- caller may set `limit` and opaque `cursor`
- response `Link` may contain a URL with `rel="next"`
- response JSON may contain `_links.next`
- absence of both means the collection ended

API faithful operations return one response. Workflow iteration is defined in
[api-v2-operation-model.md](api-v2-operation-model.md#pagination).

## Error handling

Documented response codes do not form an allowlist. Any non-2xx status,
including an undocumented 429 or 5xx, is represented as an API failure.

- 401 is classified as authentication failure without repeating credentials
- 403, when returned, is a permission failure
- 404 intentionally does not distinguish missing from hidden content
- 429 may expose allowlisted `Retry-After`; v1 does not retry automatically
- malformed JSON for a JSON response is `INVALID_API_RESPONSE`

## Spec divergences requiring explicit tests

| Source characteristic | Local behavior | Reason |
| --- | --- | --- |
| page path ID is OpenAPI int64 | decimal string input | avoid JavaScript precision loss; response IDs are strings |
| direct-children sort schema has unusual `items` under string | validate one `ContentSortOrder` value | align docs and enum intent |
| OpenAPI defaults | display but do not inject | preserve server default semantics |
| int64 response values | lossless JSON pipeline | avoid numeric lexeme corruption |
| deprecated child-pages endpoint exists | exclude | new implementation uses direct children |

Each override belongs in generated metadata plus reviewed policy and appears in
`operations describe`.

## Coverage expansion

After the initial snapshot milestone, Space and remaining Page read-only
operations are added with the same process:

1. generated OpenAPI metadata
2. reviewed scope and policy
3. input and response conformance tests
4. safe-header and diagnostic tests
5. catalog state changed from `planned` to `implemented`

Write operations require a separate reviewed permission, dry-run and conflict
contract before becoming executable.
