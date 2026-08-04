# Snapshot-to-Markdown Format v1

## Purpose

`snapshot.export-markdown` converts a finalized
[`page.export-subtree`](snapshot-format.md) API v2 snapshot into an offline,
page-ID-based Markdown view. It does not contact Confluence, read credentials,
or alter the input snapshot.

The API snapshot, in particular each `body.storage.xml`, remains the canonical
source. Markdown is a derived and replaceable representation; it is not an
input for a Confluence write operation in this release.

## Workflow input

```json
{
  "inputDirectory": "workplace/export-100",
  "outputDirectory": "workplace/export-100-markdown"
}
```

- `inputDirectory` must name a finalized snapshot directory. Its `export.json`
  must identify `miku-confluence.export/v1` and set `complete` to `true`.
- `outputDirectory` must not exist. The same root/current-directory/home and
  non-symbolic-link-parent protections as snapshot export apply.
- both directories are local filesystem paths; no absolute path is recorded in
  the resulting manifest.
- unknown input properties are errors.

## Directory layout

```text
<outputDirectory>/
├── index.md
├── markdown-export.json
├── tree.json
└── pages/
    └── <pageId>/
        ├── page.md
        ├── page.metadata.json
        ├── page.attributes.json
        ├── diagnostics.json
        └── attachments/
            └── <attachmentId>/
                ├── attachment.metadata.json
                └── content.<ext>
```

The directory is flat by decimal page ID, exactly as in the input snapshot.
Page title changes and page moves therefore change `page.md` metadata or
`tree.json`, never the page directory name.

`tree.json` is copied byte-for-byte from the finalized source snapshot. The
source snapshot root directory itself is deliberately not recorded, so the
derived output can be relocated independently.

### index.md

index.md is a generated, human-facing navigation file. It is not a Confluence
page body and is never used as a Markdown-to-Storage input. It contains the
root page and each exported descendant as relative links to their stable
pages/<pageId>/page.md locations, indented by the snapshot's
traversalParentPageId relationship.

The index has no export timestamp, local path, credential, or page content
other than the API page titles. It is therefore deterministic for an unchanged
snapshot. If a legacy or externally constructed snapshot lacks a usable parent
relationship for one written page, that page is listed under Additional
exported pages rather than being attached speculatively.

## Page artifacts

### `page.md`

Every page begins with generated YAML front matter, then one generated H1
heading from the API v2 `title` field, then the conversion of
`body.storage.xml`.

```yaml
---
mikuConfluence:
  schemaVersion: 1
  source:
    pageId: "100"
    spaceId: "10"
    version: 7
    storageSha256: "<source body.storage.xml SHA-256>"
  attributes:
    path: "page.attributes.json"
    sha256: "<exact sidecar bytes SHA-256>"
---
```

`mikuConfluence` is a reserved namespace. Its page ID, space ID, source
version, and Storage digest identify the origin and enable later base/plan
checks; they never authorize reusing an ID at a new target page. The front
matter is never accepted as direct Storage-write input. It is accepted by the
local-only `page.inspect-markdown-preservation` workflow solely to verify that
the adjacent sidecar belongs to the selected complete snapshot page.

The initial conversion supports common storage/XHTML constructs:

- paragraphs, headings, thematic breaks, hard breaks, block quotes
- emphasis, strong text, strike-through, inline code and preformatted code
- ordered and unordered lists
- links and images

An `ac:link` to a page present in the snapshot becomes a relative link to that
page's `../<pageId>/page.md`; an unresolved page link is represented with its
stable `confluence-page:<pageId>` target and a diagnostic. Attachment links and
images use the copied ID-based `attachments/<attachmentId>/content.<ext>` path
when a unique downloaded attachment is available.

Top-level Confluence macros, complex tables, and other storage elements outside
the supported subset are never silently discarded. They are emitted as a
labelled `confluence-extension` fenced block with a generated `blockKey`; the
sidecar v4 holds the raw fragment and its digest. The Markdown contains no raw
XML. A duplicate, missing, unknown, or changed extension is rejected during
preserving preparation. Nested unsupported nodes remain the older visible
`confluence-storage` fallback and are not rescuable in this phase.

Known presentation attributes (`data-font-size`, `font-size`, `margin-left`,
`text-align`, `color`, and `background-color`) have no ordinary Markdown
equivalent. The converter preserves their value in `page.attributes.json` and
emits one `PRESENTATION_ATTRIBUTE_PRESERVED` warning per affected element,
including its source-storage path and attribute names. It does not silently
claim that the Markdown text itself represents those attributes.

### `page.metadata.json`

```json
{
  "schemaVersion": "miku-confluence.markdown-page/v1",
  "pageId": "100",
  "title": "Root page",
  "spaceId": "10",
  "source": {
    "page": "pages/100/page.api-v2.json",
    "storage": "pages/100/body.storage.xml"
  }
}
```

This is the machine-readable page identity and source-artifact reference. It
also records the source Storage digest and attribute-sidecar path/digest for
tools which prefer JSON over Markdown front matter.

### `page.attributes.json`

```json
{
  "schemaVersion": "miku-confluence.markdown-page-attributes/v4",
  "pageId": "100",
  "source": {
    "storageSha256": "<source body.storage.xml SHA-256>",
    "version": 7,
    "markdownBodySha256": "<generated Markdown body SHA-256>",
    "mappingProfile": "miku-confluence.markdown-block-map/v1"
  },
  "blocks": [
    {
      "blockKey": "b-<deterministic digest>",
      "nodeName": "p",
      "storagePath": "$.children[4]",
      "storageSubtreeSha256": "<source subtree SHA-256>",
      "baseline": {
        "kind": "paragraph",
        "markdownPath": "$.blocks[4]",
        "normalized": { "kind": "paragraph", "value": "Example text" },
        "normalizedSha256": "<normalized block SHA-256>",
        "parentKey": null,
        "occurrence": 1
      }
    }
  ],
  "extensions": [
    {
      "blockKey": "b-<deterministic digest>",
      "kind": "structured-macro",
      "label": "info",
      "storagePath": "$.children[5]",
      "storageFragment": "<ac:structured-macro .../>",
      "storageFragmentSha256": "<fragment SHA-256>"
    }
  ],
  "inlineRanges": [
    {
      "itemKey": "i-<deterministic digest>",
      "attribute": "color",
      "blockKey": "b-<deterministic digest>",
      "normalizedInlinePath": "$.blocks[4].inlineSource.children[1]",
      "sourceRange": { "start": 7, "end": 13 },
      "sourceText": "coloured",
      "sourceTextSha256": "<digest>",
      "sourceTextOccurrenceCount": 1,
      "storagePath": "$.children[4].children[1]"
    }
  ],
  "annotations": [
    {
      "blockKey": "b-<deterministic digest>",
      "storagePath": "$.children[4]",
      "nodeName": "p",
      "opaqueIdentifiers": { "local-id": "example-local-id" },
      "presentation": { "text-align": "center" }
    }
  ]
}
```

The v4 sidecar preserves recognised opaque IDs (`local-id`, `ac:local-id`, and
`ac:macro-id`) and presentation attributes separately from readable Markdown.
It also records a digest-bound top-level baseline block map and, for the typed
inline subset, exact source text/range evidence. `storagePath`, range offsets,
and the inline path are source evidence, not edit-stable Markdown selectors.
`blockKey` identifies a block only inside this export lineage and is never a
Confluence content ID.

`page.inspect-markdown-preservation` validates the front matter, v4 sidecar,
and complete snapshot provenance, then writes a new local mapping report,
preservation ledger, and diagnostics directory. It does not load credentials,
generate candidate Storage, create a plan, or contact the connected Confluence
site. Sidecar substitution, stale base information, ambiguous mapping, or an
unverified opaque identifier is reported explicitly and makes the inspection
not mapping-eligible.

`page.prepare-markdown-update` may be given the same explicit preservation
profile to create a local-only review candidate. Phase 22.2b-1 restores only
direct, uniquely mapped `text-align` and `margin-left` values on compatible
top-level paragraphs or headings. The source Storage is re-inspected so an
unknown or duplicate style declaration cannot disappear merely because it was
not an ordinary Markdown feature. Phase 22.2b-2 additionally restores typed
`color`, `background-color`, `font-size`, and `data-font-size` only where the
generated inline baseline and candidate each prove one exact range in a
uniquely mapped compatible block. Phase 22.2c also reinserts an unchanged
top-level `confluence-extension` fragment byte-for-byte from the sidecar when
its key, kind, label, source fragment, and placement all match. Editing across
a preserved range, repeated range text, nested source markup, opaque
identifiers, nested macros/tasks, and table metadata remain blocked. Its
preserving plan is intentionally not accepted by the current apply workflow.

The reviewed Phase 22.2 mapping, cleanliness, stale-detection, preservation,
and postcondition design is recorded in
[Markdown/Storage Preservation Round-trip Design](markdown-storage-preservation-design.md).
It deliberately keeps ordinary blocks free of hidden IDs and treats the current
v4 sidecar as local preservation evidence; the narrow review-only block,
exact-inline, and opaque-extension rescues are implemented, while writable
apply remains a later profile phase.

### `diagnostics.json`

```json
{
  "schemaVersion": "miku-confluence.markdown-page-diagnostics/v1",
  "pageId": "100",
  "items": []
}
```

Diagnostics have the common CLI diagnostic shape. They contain no credential,
HTTP header, complete local path, or Confluence response URL.

## Attachment artifacts

When a source attachment directory has both a valid `content.json` and the
named content file, the converter copies the content file and writes a small
`attachment.metadata.json` sidecar. The original attachment API response is
not copied because the source snapshot remains canonical.

Missing, malformed, duplicate-name, or unavailable attachment artifacts do not
make the completed source snapshot mutable or change it. References which
cannot be mapped get an explicit diagnostic and a stable
`confluence-attachment:<name>` target instead.

## `markdown-export.json`

The manifest is written last inside an adjacent staging directory, then the
directory is renamed atomically.

```json
{
  "schemaVersion": "miku-confluence.markdown-export/v1",
  "complete": true,
  "source": {
    "snapshotSchemaVersion": "miku-confluence.export/v1",
    "rootPageId": "100"
  },
  "paths": {
    "tree": "tree.json",
    "pages": "pages"
  },
  "counts": {
    "pagesConverted": 1,
    "pagesWithWarnings": 0,
    "attachmentsCopied": 0,
    "attributesPreserved": 0
  },
  "diagnostics": {
    "summary": { "info": 0, "warning": 0, "error": 0 },
    "items": []
  }
}
```

`complete` means every `written` page in a complete input snapshot was
converted and its artifacts were finalized. It does not claim that every
Confluence storage construct has a native Markdown equivalent; such cases are
explicit warnings and retain their storage fallback.

## Safety and determinism

- The converter refuses an incomplete source snapshot, a source directory that
  is a symbolic link, missing required page artifacts, unsafe IDs, or an
  existing output path.
- It writes only beneath a private, sibling staging directory and never
  replaces an existing output directory.
- Page order follows `tree.json`; attachment IDs sort by code point.
- Source XML is parsed as XML, not rewritten by regular expressions.
- No network request, environment-variable credential read, or Confluence API
  operation occurs in normal or dry-run conversion.
