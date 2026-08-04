# Confluence REST API v2 Mapping

## Checked source

This mapping was checked against the official Confluence Cloud REST API v2
OpenAPI document on 2026-08-04.

| Field | Value |
| --- | --- |
| Source | <https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json> |
| Retrieved at | `2026-08-04T00:14:54.111Z` |
| OpenAPI version | `3.0.3` |
| API `info.version` | `2.0.0` |
| SHA-256 | `c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5` |
| Server base | `https://{your-domain}/wiki/api/v2` |

The online document can change without the `info.version` changing. The source
digest and generated-operation diff are the compatibility anchors.

## Implemented operation table

| CLI operation | Official operation ID | Method and v2 path | OAuth scope | Policy |
| --- | --- | --- | --- | --- |
| `api.v2.getPageById` | `getPageById` | `GET /pages/{id}` | `read:page:confluence` | READ, implemented; Phase 3 |
| `api.v2.getPageDirectChildren` | `getPageDirectChildren` | `GET /pages/{id}/direct-children` | `read:hierarchical-content:confluence` | READ, implemented; Phase 3 |
| `api.v2.getPageAttachments` | `getPageAttachments` | `GET /pages/{id}/attachments` | `read:attachment:confluence` | READ, implemented; Phase 3 |
| `api.v2.getAttachmentById` | `getAttachmentById` | `GET /attachments/{id}` | `read:attachment:confluence` | READ, implemented; Phase 3 |
| `api.v2.getAttachmentLabels` | `getAttachmentLabels` | `GET /attachments/{id}/labels` | `read:attachment:confluence` | READ, implemented; Phase 11 |
| `api.v2.getBlogPosts` | `getBlogPosts` | `GET /blogposts` | `read:page:confluence` | READ, implemented; Phase 12 |
| `api.v2.getBlogPostById` | `getBlogPostById` | `GET /blogposts/{id}` | `read:page:confluence` | READ, implemented; Phase 12 |
| `api.v2.getBlogPostLabels` | `getBlogPostLabels` | `GET /blogposts/{id}/labels` | `read:page:confluence` | READ, implemented; Phase 13 |
| `api.v2.getCustomContentByType` | `getCustomContentByType` | `GET /custom-content` | `read:custom-content:confluence` | READ, implemented; Phase 14 |
| `api.v2.getCustomContentById` | `getCustomContentById` | `GET /custom-content/{id}` | `read:custom-content:confluence` | READ, implemented; Phase 14 |
| `api.v2.getLabels` | `getLabels` | `GET /labels` | `read:label:confluence` | READ, implemented; Phase 9 |
| `api.v2.getLabelAttachments` | `getLabelAttachments` | `GET /labels/{id}/attachments` | `read:attachment:confluence` | READ, implemented; Phase 11 |
| `api.v2.getLabelBlogPosts` | `getLabelBlogPosts` | `GET /labels/{id}/blogposts` | `read:page:confluence` | READ, implemented; Phase 13 |
| `api.v2.getLabelPages` | `getLabelPages` | `GET /labels/{id}/pages` | `read:page:confluence` | READ, implemented; Phase 9 |
| `api.v2.getPageLabels` | `getPageLabels` | `GET /pages/{id}/labels` | `read:page:confluence` | READ, implemented; Phase 10 |
| `api.v2.getPages` | `getPages` | `GET /pages` | `read:page:confluence` | READ, implemented; Phase 8 |
| `api.v2.getPagesInSpace` | `getPagesInSpace` | `GET /spaces/{id}/pages` | `read:page:confluence` | READ, implemented; Phase 8 |
| `api.v2.getSpaces` | `getSpaces` | `GET /spaces` | `read:space:confluence` | READ, implemented; Phase 8 |
| `api.v2.getSpaceById` | `getSpaceById` | `GET /spaces/{id}` | `read:space:confluence` | READ, implemented; Phase 8 |
| `api.v2.getSpaceLabels` | `getSpaceLabels` | `GET /spaces/{id}/labels` | `read:space:confluence` | READ, implemented; Phase 10 |
| `api.v2.createPage` | `createPage` | `POST /pages` | `write:page:confluence` | CREATE + `--confirm-destructive`, implemented; Phase 19 |
| `api.v2.updatePage` | `updatePage` | `PUT /pages/{id}` | `write:page:confluence` | UPDATE + `--confirm-destructive`, implemented; Phase 17 |

The twenty read operations declare Basic auth and Connect `READ`; `createPage`
and `updatePage` declare Basic auth and Connect `WRITE` in the checked OpenAPI.
None is deprecated or experimental in that source.

## `api.v2.createPage` (Phase 19)

`api.v2.createPage` is the API-faithful `POST /pages` operation. Its official
JSON body requires decimal-string `spaceId`; the direct body form permits a
parent ID, status, title, and Storage representation. The reviewed create
Workflow intentionally accepts only child-page creation: it fixes a decimal
`parentId`, `status: "current"`, a title, and `body.representation: "storage"`
inside an immutable plan. It does not expose the API's root-level option.

The reviewed policy requires `CREATE` in both the environment maximum and
`--allow`, plus `--confirm-destructive` before credentials are resolved. A
dry-run validates the registered body and exposes only `POST`, the sanitized
relative path, and `application/json`; it does not expose candidate content or
contact Confluence. A confirmed non-dry-run sends exactly one POST and does not
retry or merge. `page.apply-markdown-create` owns the separate reviewed-plan
composition: it re-reads the returned page ID with Storage XML and verifies the
accepted representation.

## `api.v2.updatePage` (Phase 17)

`api.v2.updatePage` is the API-faithful `PUT /pages/{id}` operation. Its path
`id` follows the existing decimal-string `int64` policy. The generated JSON
body contract requires `id`, `status` (`current` or `draft`), `title`, `body`,
and `version`; the supported source body forms are the official direct
`PageBodyWrite` and nested `PageNestedBodyWrite` representations.

The reviewed policy requires `UPDATE` in both the environment maximum and
`--allow`, plus `--confirm-destructive` before credentials are resolved. A
dry-run validates the registered body and exposes only `PUT`, the sanitized
relative path, and `application/json`; it does not expose candidate content or
contact Confluence. A confirmed non-dry-run sends exactly one request with
`Accept: application/json` and `Content-Type: application/json`. It does not
retry or merge. `page.apply-markdown-update` (Phase 18) owns the separate
reviewed-plan composition: it re-fetches the page before and after the one PUT,
without changing this API-faithful operation's one-request contract.

## Space and Page listing (Phase 8)

The four Phase 8 operations are API-faithful, single-request reads. They never
follow a response cursor automatically. Each list result exposes the reviewed
`Link` header and response body so a caller can inspect or explicitly use the
next cursor.

| Operation | Key input policy |
| --- | --- |
| `api.v2.getSpaces` | filters visible spaces; `ids` is a decimal-string array and `keys`, labels, status, sort, cursor, and limit retain their OpenAPI names |
| `api.v2.getSpaceById` | path `id` is a decimal string; `description-format` and reviewed include flags are optional |
| `api.v2.getPages` | `id` and `space-id` filters are decimal-string arrays; status, title, body-format, subtype, cursor, and limit are optional |
| `api.v2.getPagesInSpace` | path `id` is a decimal string; depth, sort, status, title, body-format, cursor, and limit are optional |

The source schemas describe these ID values as `int64`. To avoid JavaScript
precision loss, all scalar path IDs and `int64` filter arrays use decimal
strings locally. Arrays are serialized as repeated query keys rather than a
custom comma-joined encoding; this is the existing faithful request-builder
rule for OpenAPI array parameters.

## Label discovery and label-page listing (Phase 9)

`api.v2.getLabels` exposes one cursor page of labels, while
`api.v2.getLabelPages` lists one cursor page of pages for the decimal-string
label path ID. Both are API-faithful single-request reads. `getLabels` accepts
decimal-string `label-id` filters, label prefix filters, cursor, limit, and the
reviewed `LabelSortOrder`; `getLabelPages` accepts decimal-string `space-id`
filters, body format, page sort, cursor, and limit. Their array query values
use the same repeated-key encoding and the latter rejects more than the
OpenAPI maximum of 100 space IDs.

## Page and Space label relations (Phase 10)

`api.v2.getPageLabels` and `api.v2.getSpaceLabels` each expose the labels of
one decimal-string path ID in one cursor-page response. The page endpoint
permits `my`, `team`, `global`, or `system` prefix filtering; the space endpoint
permits `my` or `team`. Both preserve the OpenAPI parameter names for prefix,
cursor, and limit, and normalize the malformed source `sort` schema to the
reviewed `LabelSortOrder` string enum. No cursor is followed automatically.

## Attachment and Label relations (Phase 11)

`api.v2.getAttachmentLabels` returns one cursor page of labels for a
decimal-string attachment ID, with the same page-label prefix enum and reviewed
`LabelSortOrder` normalization. `api.v2.getLabelAttachments` returns one cursor
page of attachments for a decimal-string label ID; its `sort` parameter remains
the official `AttachmentSortOrder`. Neither operation automatically follows a
cursor.

## Blogpost list and get (Phase 12)

`api.v2.getBlogPosts` returns one cursor page of blogposts. Its `id` and
`space-id` filters are decimal-string arrays; sort, status, title, body format,
cursor, and limit retain their official names. `api.v2.getBlogPostById` takes a
decimal-string path ID and exposes the official body, status, version, and
include query flags. Neither operation follows a response cursor automatically.

## Blogpost and Label relations (Phase 13)

`api.v2.getBlogPostLabels` returns one cursor page of labels for a
decimal-string Blogpost ID, with the content-label prefix enum and reviewed
`LabelSortOrder` normalization. `api.v2.getLabelBlogPosts` returns one cursor
page of Blogposts for a decimal-string label ID, preserving optional
decimal-string `space-id` filters, body format, `BlogPostSortOrder`, cursor,
and limit. Neither operation automatically follows a cursor.

## Custom Content list and get (Phase 14)

`api.v2.getCustomContentByType` requires the official custom content `type`
string and returns one cursor page. Optional content IDs and space IDs are
decimal-string arrays with their OpenAPI item limits; sort, cursor, limit, and
body format retain their source names. `api.v2.getCustomContentById` takes a
decimal-string path ID and exposes raw/storage-compatible body formats plus the
official version/include flags. Neither operation follows a cursor automatically.

## Deferred read-only coverage after Phase 14

The following resource families remain absent from the executable catalog until
a concrete product Workflow requires them: likes, comments, content properties,
versions, classification, operations, Custom Content relations, and the
space-scoped `getCustomContentByTypeInSpace`. The global Custom Content list
already accepts `space-id`, so the space-specific variant is not required for
the current core read use case.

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
