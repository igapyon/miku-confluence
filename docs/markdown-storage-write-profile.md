# Markdown/Storage Writable Profile v1

## Status and scope

This is the normative Phase 15 contract and implemented Phase 16 offline
prepare boundary for a future, guarded Confluence Page update from Markdown.
It defines representation eligibility and offline artifacts only. The Phase 16
prepare command sends no `PUT`, reads no credential, and changes no page in a
tenant (the connected Confluence site).

The profile identifier is:

```text
miku-confluence.markdown-storage-profile/v1
```

Profile v1 remains the strict fully-representable-page contract. It does not
consume attribute sidecars or opaque Storage extensions. The separately
reviewed [Markdown/Storage Preservation Round-trip Design](markdown-storage-preservation-design.md)
defines a future explicit preserving profile; it does not silently broaden
this profile.

The keywords MUST, MUST NOT, SHOULD, and MAY describe contract requirements.

## Canonical representation and artifact roles

Confluence Storage XML fetched from the API is the canonical page body. The
four Markdown roles remain distinct:

- `M0`: initial Markdown derived from canonical base Storage XML `X0`
- `Mw`: immutable human-edited working Markdown
- `Mc`: preview Markdown derived from candidate Storage XML `Xc`
- `Ma`: post-update Markdown derived from re-fetched canonical Storage XML `X1`

`Xc`, `Mw`, and an approved plan are proposals or review artifacts. None
becomes canonical until a later apply workflow re-fetches `X1` after a
successful update. A workflow MUST NOT overwrite `Mw`.

## Working document envelope and page title

The initial working document is the exported `page.md` form:

```markdown
# Current page title

Page body starts here.
```

The first block MUST be a level-one ATX heading containing plain text only. It
is the document envelope title and is not part of the normalized body tree.
Its decoded text MUST equal the snapshot page title exactly. Changing it,
adding inline formatting to it, or omitting it is a blocking error.

Page title updates are outside profile v1. A later workflow may add a separate
reviewed title operation. A Page body update prepared under this profile MUST
reuse the current title from the snapshot and current-page re-fetch.

An `h1` in the page body remains representable by placing it after the envelope
heading. The blank line between the envelope and body is required in emitted
fixtures but is not semantically significant after parsing.

## Bidirectional mapping

Only the following constructs are writable. Candidate generation MUST emit the
canonical Storage spelling in the last column. Storage eligibility MAY accept
the reviewed aliases listed below, but normalization maps them to the same
structure.

| Construct | Writable Markdown | Eligible Storage input | Canonical candidate Storage |
| --- | --- | --- | --- |
| Paragraph | one or more inline nodes | `<p>` with inline children | `<p>...</p>` |
| Heading | ATX `#` through `######` | `<h1>` through `<h6>` | matching `<h1>` through `<h6>` |
| Strong | `**text**` or `__text__` | `<strong>` or `<b>` | `<strong>...</strong>` |
| Emphasis | `*text*` or `_text_` | `<em>` or `<i>` | `<em>...</em>` |
| Strike | `~~text~~` | exact line-through span, or `<del>`, `<s>`, `<strike>` | `<span style="text-decoration: line-through;">...</span>` |
| Inline code | one code span, any sufficient backtick fence | `<code>` | `<code>...</code>` |
| Hard break | two trailing spaces plus line break, or escaped line break | `<br>` | `<br />` |
| Thematic break | CommonMark thematic break | `<hr>` | `<hr />` |
| Unordered list | `-`, `*`, or `+`; at most four levels | `<ul><li>...` | `<ul><li>...` |
| Ordered list | decimal marker; at most four levels; start is `1` | `<ol><li>...` without `start` | `<ol><li>...` |
| Block quote | one or more paragraph blocks | `<blockquote>` containing only `<p>` | `<blockquote><p>...` |
| Code block | fenced or indented, with no info string | `<pre>` | `<pre>...</pre>` |
| External link | inline link to an absolute `https` URL, no title | `<a href="https://...">` with no other attributes | `<a href="https://...">...</a>` |
| Simple table | pipe table with one header row and at least one body row | `<table><tbody>` with one all-`th` row followed by all-`td` rows | `<table><tbody>...` |

Plain text is allowed inside the inline containers above. XML character
references and Markdown escapes are decoded before comparison and re-escaped
for their target representation.

### Inline and block constraints

- Inline containers MAY nest, but links MUST NOT nest inside links and inline
  code contains literal text rather than child formatting.
- Soft line breaks inside a paragraph normalize to one space. Hard breaks
  remain explicit nodes.
- A list item contains one non-empty inline sequence and MAY end with one
  nested list. Multi-paragraph items, task markers, block quotes, code blocks,
  and tables inside list items are not writable in v1.
- List nesting is limited to four list containers including the outer list.
- Ordered lists always have semantic start `1`. Other starts are unsupported;
  later marker numerals do not carry meaning and normalize to sequential order.
- A block quote contains paragraphs only and MUST NOT nest another block quote.
- A code block has no language or other info string. CRLF/CR is normalized to
  LF. The one syntactic line ending immediately before a closing fence is not
  content; any additional blank line is preserved.

### Simple table constraints

A writable table has one header row, one or more body rows, and between one and
twenty columns. Every row has exactly the header column count. Header cells are
all `th`; body cells are all `td`. Cells contain inline content only and MUST
NOT contain hard breaks.

`rowspan`, `colspan`, `style`, width, layout, nested tables, multiple header
rows, missing headers, captions, `thead`, `tfoot`, and mixed `th`/`td` rows are
unsupported. An eligible Storage table MAY omit `tbody`; candidate generation
always emits exactly one `tbody`.

## Storage XML eligibility

Eligibility is checked over the complete Storage fragment, not just the nodes
touched by the human. The fragment MUST parse as XML and every element,
attribute, text node, and placement MUST belong to this profile.

Top-level writable block elements are `p`, `h1`–`h6`, `hr`, `ul`, `ol`,
`blockquote`, `pre`, and `table`. The inline elements are `strong`, `b`, `em`,
`i`, `span`, `del`, `s`, `strike`, `code`, `br`, and `a`, subject to the mapping
and placement rules above.

No attributes are accepted except:

- `span style="text-decoration: line-through;"` exactly after surrounding
  ASCII whitespace normalization
- `a href="..."` where the URL passes the external-link rule

Comments and processing instructions are ignored for read-only export but make
a body ineligible for writing because their round-trip preservation is not
defined. Namespace declarations on an API fragment wrapper are not body nodes.

An unsupported node anywhere makes the entire page export-only. The prepare
workflow MUST NOT preserve an opaque node beside rewritten content and MUST NOT
silently drop, unwrap, or stringify it for a write.

## Reference policy

Profile v1 supports only absolute external `https` links. The URL MUST have a
non-empty host, MUST NOT contain user information, and MUST NOT use a local,
relative, protocol-relative, `javascript`, `data`, `file`, or custom scheme.
Fragments and queries in an otherwise eligible HTTPS URL are preserved.

The following remain export-only in profile v1:

- internal Page, Blogpost, Space, user, or content-entity references
- `confluence-page:` and `confluence-attachment:` fallback destinations
- relative links generated by `snapshot.export-markdown`
- attachment links, attachment images, external images, and all image syntax
- mentions, anchors represented by `ac:link`, and smart/embedded content

No reference is resolved from a title or filename during candidate generation.
Adding internal Page or attachment writes later requires a separate ID-based
resolver contract and authorization check.

## Explicitly unsupported content

The following are blocking even when the read-only exporter can display a
fallback:

- raw HTML in Markdown
- macros, including code macros and any `ac:structured-macro`
- page layouts and all `ac:layout*` elements
- tasks, mentions, placeholders, templates, and emojis
- images and embedded media
- unknown `ac:*`, `ri:*`, `at:*`, HTML, or namespaced elements
- color, alignment, underline, superscript, subscript, typography, or arbitrary
  `style`/`class` attributes
- definition lists, footnotes, autolinks not parsed as reviewed HTTPS links,
  and HTML entities with no valid XML representation
- complex lists, complex tables, and any construct outside the mapping table

Unsupported or mixed content yields diagnostics and `applyAction: "blocked"`.
It never becomes a warning-only update.

## Normalized Markdown structure

Both sides of a comparison are parsed into
`miku-confluence.normalized-markdown/v1`, defined by
[`normalized-markdown.schema.json`](schemas/normalized-markdown.schema.json).
The document title is recorded separately and body blocks use a small typed
tree. Adjacent text nodes are coalesced and empty formatting containers are
removed.

Normalization applies these deterministic rules:

1. Decode Markdown escapes and XML character references to Unicode scalar text.
2. Normalize CRLF and CR to LF. A Unicode BOM is not content.
3. Ignore blank-line count between blocks and trailing spaces except where they
   form a hard break.
4. Normalize soft paragraph line breaks to one ASCII space.
5. Normalize equivalent emphasis, list-marker, thematic-break, and fence
   spellings to node types.
6. Preserve heading level, list kind and boundaries, list nesting, hard breaks,
   code text, link targets, table shape, and all visible text.
7. Preserve external URL strings after Markdown/XML escape decoding; do not
   reorder, decode, or otherwise rewrite their query or fragment.

The normalized JSON byte form used for digests is RFC 8785 JSON Canonicalization
Scheme (JCS), encoded as UTF-8 and hashed with SHA-256.

## Structural equivalence and no-op detection

The comparison result follows
[`markdown-equivalence.schema.json`](schemas/markdown-equivalence.schema.json).
Classifications are:

- `byte-identical`: source Markdown bytes are equal
- `structurally-equivalent`: bytes differ but normalized trees are equal
- `material-difference`: normalized trees differ
- `invalid`: either side cannot be represented by this profile

Marker choice, blank-line count, line ending, escaping, and a sufficient fence
length may be reported as normalization notes only when the normalized trees
are equal. Lost or changed text, heading level, hard break, code content, link
target, list boundary, nesting, table shape, or inline meaning is always
material.

No-op detection compares normalized `M0` and `Mw`. When they are equal, the
plan uses `applyAction: "no-op"`; it MUST NOT perform a remote update even if
Markdown spelling or candidate XML serialization differs. Candidate safety is
separately checked by comparing normalized `Mw` with `Mc`. A material or invalid
round trip uses `applyAction: "blocked"`.

## Offline prepare artifact contract

The Phase 16 prepare writes a new, non-existing directory atomically:

```text
<outputDirectory>/
├── update-plan.json
└── artifacts/
    ├── base.storage.xml
    ├── initial.md
    ├── working.md
    ├── candidate.storage.xml
    ├── preview.md
    ├── equivalence.json
    ├── diff.patch
    └── diagnostics.json
```

The original `Mw` path is never modified; `artifacts/working.md` is an immutable
copy whose exact bytes are hashed. All paths in `update-plan.json` are relative,
use `/`, and MUST remain under the plan directory.

[`markdown-update-plan.schema.json`](schemas/markdown-update-plan.schema.json)
defines the plan. Exact artifact bytes use SHA-256. `planDigest` is SHA-256 of
the RFC 8785 canonicalized plan object after removing the complete `planDigest`
property. No timestamp or absolute local path is included, so identical inputs
produce a byte-identical plan and digest.

An update action records current page ID/title, base version, base Storage
digest, candidate digest, and next version. `nextVersion` MUST equal
`baseVersion + 1`; all repeated page IDs and titles MUST match. These are
cross-field requirements in this contract even where JSON Schema cannot express
the arithmetic or equality.

The plan contains no credential, Authorization value, API token, signed URL,
unredacted environment object, response body other than the reviewed local
artifacts, or absolute filesystem path.

## Implemented offline prepare operation (Phase 16)

The operation name is `page.prepare-markdown-update`. Its input is:

```json
{
  "snapshotDirectory": "snapshot",
  "pageId": "123",
  "workingMarkdownPath": "working/page.md",
  "outputDirectory": "prepared-update"
}
```

The snapshot MUST be complete. Its requested page MUST be a written, current
page, and `page.api-v2.json` Storage body MUST exactly equal
`body.storage.xml`. The working Markdown MUST be a regular, non-symbolic-link
file. Optional `expectedBaseStorageSha256` and
`expectedWorkingMarkdownSha256` MUST each be lowercase SHA-256 values; when
supplied, they are checked before any output directory is created.

The command stages every artifact and atomically creates `outputDirectory` only
after the plan is complete. An `update` plan contains a canonical candidate and
an `api.v2.updatePage` request description for later review; it does not send
that request. A `no-op` plan has no request. An unsupported or non-equivalent
input returns a blocked result and retains the base, initial, working, and
diagnostic review artifacts.

`--dry-run` validates only the input shape and reports the artifact layout.
Both dry-run and normal prepare are local-only: they do not resolve
environment configuration, invoke `fetch`, contact a tenant, or send a
Confluence API request.

This section describes the strict writable profile v1 when
`preservationProfile` is absent. Supplying
`miku-confluence.markdown-preservation/v1` selects the separate preserving
review mode documented in [Markdown/Storage Preservation Round-trip
Design](markdown-storage-preservation-design.md); its candidate plan is not
accepted by the apply operation yet.

## Implemented reviewed apply operation (Phase 18)

The operation name is `page.apply-markdown-update`. Its normal invocation is
guarded by `--allow UPDATE --confirm-destructive` and receives the exact review
digest explicitly:

```json
{
  "planDirectory": "prepared-update",
  "expectedPlanDigest": "<update-plan.json planDigest.value>",
  "attemptDirectory": "update-attempt"
}
```

`planDirectory` remains immutable. The Workflow validates the plan's RFC 8785
digest and every referenced file digest before it reads configuration. A new
non-existing `attemptDirectory` is created atomically with this form:

```text
<attemptDirectory>/
├── attempt.json
└── artifacts/
    ├── remote-before.storage.xml       # written after successful precondition GET
    ├── accepted.storage.xml            # canonical X1 when postcondition parse succeeds
    ├── accepted.md                     # Ma derived from X1
    └── postcondition.json              # Mw/Mc/Ma comparison record
```

For an `update`, the request sequence is exactly GET current page with Storage
XML, one PUT with plan-derived candidate `Xc`, then GET current page with
Storage XML. The first GET must match page ID, `baseVersion`, and base Storage
digest or the PUT is not issued. The second GET must have `nextVersion` and be
structurally equivalent to both candidate and working Markdown. Otherwise the
attempt is `unresolved`; it is never automatically retried or merged. A
`no-op` produces only `attempt.json` with request count zero. A blocked plan
also produces an attempt record and makes no request. None of these outcomes
changes the original `Mw` file.

## Implemented reviewed child-page create (Phase 19)

`page.prepare-markdown-create` applies the same profile to a new page without a
snapshot. It accepts a decimal `spaceId`, decimal `parentPageId`, a non-empty
single-line `title`, and a regular non-symbolic-link Markdown file `Mw`. `Mw`
MUST start with an H1 equal to the supplied title. The operation is local-only:
it creates no Confluence content and does not read configuration, credentials,
or network.

Its new output directory is atomically written in this form:

```text
<outputDirectory>/
├── create-plan.json
└── artifacts/
    ├── working.md
    ├── candidate.storage.xml
    ├── preview.md
    ├── equivalence.json
    └── diagnostics.json
```

`create-plan.json` follows
[`markdown-create-plan.schema.json`](schemas/markdown-create-plan.schema.json).
It fixes `spaceId`, `parentPageId`, title, `status: "current"`, source OpenAPI
digest, and every artifact byte digest under RFC 8785 `planDigest`. The
candidate uses only Storage representation. The profile intentionally supports
only creating a child page; it does not expose a root-level create option.
[`markdown-create-diagnostics.schema.json`](schemas/markdown-create-diagnostics.schema.json)
defines blocked/eligible diagnostics.

`page.apply-markdown-create` receives the exact `planDigest` and requires
`--allow CREATE --confirm-destructive` for an eligible plan. It validates the
plan and every artifact before reading configuration. Its request sequence is
one POST to create the reviewed child page and one GET of the returned page ID
with Storage XML. The create response and re-read must agree on the created ID,
current status, and title; the accepted Storage and derived Markdown must be
structurally equivalent to both candidate and `Mw`.

The apply attempt is a new atomic directory:

```text
<attemptDirectory>/
├── attempt.json
└── artifacts/
    ├── accepted.storage.xml
    ├── accepted.md
    └── postcondition.json
```

`attempt.json` and `postcondition.json` follow
[`markdown-create-attempt.schema.json`](schemas/markdown-create-attempt.schema.json)
and
[`markdown-create-postcondition.schema.json`](schemas/markdown-create-postcondition.schema.json).
A blocked plan has request count zero. A failed POST, missing page ID, failed
re-read, invalid accepted Storage, or divergence leaves an `unresolved` attempt
and is never retried or merged. `Mw` is never overwritten.

## Eligibility and action decision

| Base Storage | `M0` vs `Mw` | `Mw` vs `Mc` | Action |
| --- | --- | --- | --- |
| unsupported/invalid | any | not run or invalid | `blocked` |
| eligible | equivalent | equivalent | `no-op` |
| eligible | material | equivalent | `update` |
| eligible | any | material/invalid | `blocked` |

Only `update` has `applyEligible: true`. `no-op` is a successful preparation
that deliberately has no applicable mutation. `blocked` has at least one error
diagnostic and cannot be approved into an update.

Diagnostics follow
[`markdown-update-diagnostics.schema.json`](schemas/markdown-update-diagnostics.schema.json).
They identify artifact roles and structural paths but MUST NOT repeat complete
page content or sensitive values.

## Contract fixtures

The normative, implementation-independent fixture set is in
[`test/fixtures/contracts/markdown-update/`](../test/fixtures/contracts/markdown-update/).
It demonstrates all initial writable node families, a list-marker-only
normalization, an eligible update plan, and a blocked unsupported-macro case.

Phase 16 implements the converters, validators, and local artifact writer
against these contracts. Phase 17 adds the API-faithful Page update operation
and write-safety foundation. Phase 18 implements the reviewed update boundary:
it accepts only an exact plan digest, verifies all artifact digests, re-reads
the remote page before PUT to compare ID/version/base Storage digest, and
re-reads it after a successful PUT. It saves canonical accepted Storage XML
`X1`, accepted Markdown `Ma`, comparison records, and an immutable attempt
record in a new directory. Phase 19 adds the reviewed child-page create
boundary with the same immutable plan and accepted-representation rules. Any
conflict, uncertain create, or postcondition divergence is not retried or
merged automatically, and `Mw` is never overwritten. No phase may weaken a
blocking v1 rule without introducing a new profile version.

## Official representation references

- [Confluence Storage Format](https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html)
- [Confluence Cloud REST API v2 Page operations](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/)
- [Markdown-to-Storage Update Workflow Study](markdown-to-storage-update-study.md)
