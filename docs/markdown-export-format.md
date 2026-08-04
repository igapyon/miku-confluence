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
├── markdown-export.json
├── tree.json
└── pages/
    └── <pageId>/
        ├── page.md
        ├── page.metadata.json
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

## Page artifacts

### `page.md`

Every page begins with one generated H1 heading from the API v2 `title` field,
then a blank line, then the conversion of `body.storage.xml`.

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

Confluence macros and storage elements outside this supported subset are never
silently discarded. They are emitted as a labelled `confluence-storage` fenced
block containing an XML serialization and create an `UNSUPPORTED_STORAGE_NODE`
warning in the page sidecar. This preserves an explicit review point while the
canonical `body.storage.xml` remains available in the input snapshot.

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

This is the machine-readable page identity and source-artifact reference.
`page.md` has no YAML front matter, avoiding a second parser-dependent metadata
format.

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
    "attachmentsCopied": 0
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
