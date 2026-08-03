# miku-confluence Snapshot Format v1

## Purpose

This document defines the filesystem contract produced by the
`page.export-subtree` Workflow.

The snapshot preserves Confluence REST API v2 page and attachment metadata as
the canonical exported data. Markdown is a later derived representation and is
not part of this format.

## Workflow input

Minimal input:

```json
{
  "rootPageId": "100",
  "outputDirectory": "workplace/export-100"
}
```

Full v1 input:

```json
{
  "rootPageId": "100",
  "outputDirectory": "workplace/export-100",
  "maxDepth": 100,
  "includeAttachments": false,
  "limits": {
    "maxPages": 1000,
    "maxAttachments": 5000,
    "maxAttachmentBytes": 104857600,
    "maxTotalAttachmentBytes": 1073741824,
    "maxApiRequests": 10000,
    "maxCollectionPages": 1000,
    "requestTimeoutMs": 30000,
    "downloadTimeoutMs": 120000
  }
}
```

Rules:

- the root page is always included; v1 has no `includeRoot` option
- `rootPageId` is a decimal string matching `^[0-9]+$`
- `outputDirectory` is required and must not already exist
- the resolved output must not be the filesystem root, current user home, or
  current working directory itself
- the output parent must already exist and be writable
- `maxDepth` uses root depth 0; default 100; 0 exports only the root
- `includeAttachments` defaults to `false`
- supplied limits may lower defaults or raise them only up to the hard ceilings
  in [security-and-auth.md](security-and-auth.md)
- unknown input properties are errors

Completeness is evaluated against the requested scope. A successful export
with `includeAttachments: false` is complete without attachment artifacts. A
successful `maxDepth: 0` export is complete for the requested root-only scope.

## Directory layout

```text
<outputDirectory>/
├── export.json
├── tree.json
└── pages/
    └── <pageId>/
        ├── page.api-v2.json
        ├── body.storage.xml
        ├── diagnostics.json
        └── attachments/
            └── <attachmentId>/
                ├── attachment.api-v2.json
                ├── content.json
                └── content.<ext>
```

The `attachments/` directory is omitted when attachments were not requested or
the page has no attachment artifacts.

Phase 5 implements attachment metadata and binary artifacts when
`includeAttachments: true`. Attachment download links are used only in memory;
the saved `attachment.api-v2.json` replaces known download-link fields with a
fixed redacted marker so signed query values are not persisted.

All paths stored inside JSON use `/` separators and are relative to the
snapshot root. No local absolute path is stored.

## `export.json`

Schema name:

```text
miku-confluence.export/v1
```

Example:

```json
{
  "schemaVersion": "miku-confluence.export/v1",
  "createdAt": "2026-08-03T00:00:00.000Z",
  "complete": true,
  "api": {
    "product": "Confluence Cloud",
    "version": "v2",
    "openApiVersion": "2.0.0",
    "openApiSha256": "c4bd1ed570f21cd6dee2360d9cda0d5aa09933233491c8286d60cc4fa16c5df5"
  },
  "rootPageId": "100",
  "scope": {
    "rootIncluded": true,
    "edgeType": "page-to-page",
    "maxDepth": 100,
    "includeAttachments": false
  },
  "limits": {
    "maxPages": 1000,
    "maxAttachments": 5000,
    "maxAttachmentBytes": 104857600,
    "maxTotalAttachmentBytes": 1073741824,
    "maxApiRequests": 10000,
    "maxCollectionPages": 1000,
    "requestTimeoutMs": 30000,
    "downloadTimeoutMs": 120000
  },
  "paths": {
    "tree": "tree.json",
    "pages": "pages"
  },
  "counts": {
    "pagesDiscovered": 1,
    "pagesWritten": 1,
    "pagesFailed": 0,
    "nonPageChildrenObserved": 0,
    "attachmentsDiscovered": 0,
    "attachmentsWritten": 0,
    "attachmentsFailed": 0,
    "attachmentBytesWritten": 0,
    "apiRequests": 2
  },
  "diagnostics": {
    "summary": {
      "info": 0,
      "warning": 0,
      "error": 0
    },
    "items": []
  }
}
```

`createdAt` is the finalization time in UTC. It is intentionally variable and
is not part of deterministic-content comparisons.

`export.json` is written last inside staging and is the marker that a snapshot
was finalized. A directory without a valid `export.json` is not a usable
snapshot.

## `tree.json`

Schema name:

```text
miku-confluence.tree/v1
```

Example:

```json
{
  "schemaVersion": "miku-confluence.tree/v1",
  "rootPageId": "100",
  "traversal": "breadth-first",
  "ordering": "childPosition-null-last-then-pageId",
  "nodes": [
    {
      "pageId": "100",
      "sourceParentPageId": null,
      "traversalParentPageId": null,
      "depth": 0,
      "childPosition": null,
      "traversalIndex": 0,
      "artifactStatus": "written",
      "artifactPath": "pages/100",
      "children": []
    }
  ]
}
```

Node rules:

- nodes are in breadth-first traversal order
- `traversalIndex` is the zero-based node array index
- `sourceParentPageId` is the `parentId` from the page response, including an
  ID outside the exported subtree
- `traversalParentPageId` is null for the selected root and otherwise names the
  included parent from which the node was discovered
- `childPosition` comes from the parent's direct-children response
- null child positions sort after non-null positions
- position ties use the numeric value of decimal page IDs, not JavaScript
  number conversion
- `children` contains included direct child page IDs in the same stable order
- `artifactStatus` is `written` or `failed`
- `artifactPath` is present only when a page directory was finalized

The physical directory is intentionally flat by page ID. Moving or renaming a
page changes metadata and tree relationships without renaming its artifact
directory.

## Page artifacts

### `page.api-v2.json`

Contains the `response.body` from `api.v2.getPageById` called with:

```json
{
  "path": { "id": "<pageId>" },
  "query": { "body-format": "storage" }
}
```

Unknown fields and numeric lexemes are preserved. The file is encoded as
UTF-8 JSON with LF and a final LF. Object key order is not a semantic contract.

The file is not augmented with miku-confluence fields. Local metadata belongs
in `tree.json`, `export.json`, or diagnostics.

### `body.storage.xml`

Contains exactly the string value at `body.storage.value` from
`page.api-v2.json`, encoded as UTF-8 bytes.

- do not pretty-print XML
- do not normalize line endings
- do not add a BOM
- do not add a final newline unless the API value contains one
- do not decode and re-encode XML entities

Missing or non-string `body.storage.value` is `INVALID_API_RESPONSE`; the page
fails and the snapshot is incomplete.

### `diagnostics.json`

Schema name:

```text
miku-confluence.page-diagnostics/v1
```

```json
{
  "schemaVersion": "miku-confluence.page-diagnostics/v1",
  "pageId": "100",
  "items": []
}
```

Warnings such as excluded non-page children are written here and summarized in
`export.json`. A page fetch failure may produce a page directory containing
only `diagnostics.json`; its tree node uses `artifactStatus: "failed"`.

## Page-only subtree definition

Traversal uses `api.v2.getPageDirectChildren` and includes results whose
`type` is exactly `page`. It follows page-to-page edges only.

Database, embed, folder, and whiteboard children are not traversed in v1. Each
is recorded as `UNSUPPORTED_CHILD_CONTENT_TYPE`. Because these types are
outside the declared page-to-page scope, their presence alone does not set
`complete: false`.

Every collection page is requested with `limit=250` and
`sort=child-position`; returned page children are then stably sorted before
enqueueing. The deprecated `/pages/{id}/children` endpoint is never used.

## Attachment artifacts

When `includeAttachments` is true:

1. Call `api.v2.getPageAttachments` for each successfully fetched page with
   `status=current`, `sort=created-date`, and `limit=250`.
2. Follow all safe cursor pages within limits.
3. Sort attachments by created time and then attachment ID.
4. Call `api.v2.getAttachmentById` for full metadata.
5. Save the API body as `attachment.api-v2.json`, except known download-link
   fields are redacted to avoid persisting signed URLs.
6. Resolve the API-provided download link and stream the binary with byte
   limits and SHA-256 calculation.

### `content.json`

Schema name:

```text
miku-confluence.attachment-content/v1
```

```json
{
  "schemaVersion": "miku-confluence.attachment-content/v1",
  "attachmentId": "att200",
  "originalFileName": "diagram.png",
  "mediaType": "image/png",
  "contentPath": "content.png",
  "bytes": 1234,
  "sha256": "<64 lowercase hexadecimal characters>"
}
```

Extension selection:

1. Use the final filename extension only when it is 1-16 ASCII alphanumeric
   characters; lowercase it.
2. Otherwise use a reviewed media-type mapping.
3. Otherwise use `bin`.

The original filename is metadata only. It is never used as a directory or
binary basename.

## Completeness

`complete` is false when any in-scope item cannot be proven complete,
including:

- root or descendant page fetch failure
- missing or invalid storage body
- unsafe, conflicting, cyclic, or truncated pagination
- configured page, request, attachment, or byte limit reached before scope
  completion
- attachment metadata or download failure when attachments were requested
- filesystem write or finalization failure for an in-scope artifact

Warnings that do not omit in-scope data, such as observation of a non-page
child in a page-only export, do not make the snapshot incomplete.

There is no implicit retry in v1. HTTP 429 and transient 5xx responses expose
safe retry metadata and produce an incomplete snapshot. A caller may rerun to
a new output directory.

## Atomic finalization

1. Resolve and validate the final path and existing parent.
2. Refuse any existing final path.
3. Create a private sibling staging directory owned by this process.
4. Write page and attachment artifacts using temporary files followed by
   same-directory rename.
5. Write `tree.json`.
6. Write `export.json` last.
7. Rename the staging directory to the final path.

Cleanup is limited to the exact staging directory created by the current
process. A failed final rename never deletes or replaces an existing path.

## Determinism

For the same API data and effective options:

- relative paths are identical
- page and attachment arrays are identically ordered
- `body.storage.xml` bytes are identical
- diagnostics use deterministic resource order
- JSON object key order and `createdAt` are excluded from semantic equality
