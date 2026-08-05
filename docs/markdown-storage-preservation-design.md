# Markdown/Storage Preservation Round-trip Design

## Status

This document fixes the Phase 22.2 design and records its staged
implementation. Phase 22.2a is implemented: export writes a v2 baseline block
map and `page.inspect-markdown-preservation` verifies it locally. Phase
22.2b-1 is implemented as a review-only candidate builder for a small typed
block-presentation subset. Phase 22.2b-2 adds a v3 sidecar inline-range
baseline, and Phase 22.2c adds v4 sidecar opaque fragments. Both remain
review-only. Neither phase makes front matter or
`page.attributes.json` direct Storage-write input.

The design extends, rather than weakens, the safety boundary in
[Markdown/Storage Writable Profile v1](markdown-storage-write-profile.md).
Profile v1 continues to accept only a completely representable page. A future
preserving profile will be selected explicitly and will fail closed whenever
it cannot prove how source Storage information maps to the edited Markdown.
The initial scope is an update of the same existing page. Markdown create,
snapshot create-only import, page move/sync, and cross-page identity reuse are
not broadened by this design.

## Design objective

Two properties have equal priority:

1. `page.md` remains ordinary, readable Markdown. Confluence implementation
   identifiers and presentation attributes are not repeated as HTML comments,
   custom attributes, or YAML records throughout the document.
2. Information absent from ordinary Markdown is never silently discarded.
   It is preserved in a digest-bound sidecar or explicit Storage extension,
   restored only through a proven mapping, and otherwise blocks a write.

There is no general solution that can map arbitrary Markdown rewrites back to
arbitrary Storage nodes without persistent inline identifiers. This design
therefore promises deterministic safe outcomes, not speculative recovery.

### Alternatives considered

- **Inline identity comments:** strongest identity continuity, but rejected as
  the default because they pollute ordinary Markdown and are fragile under
  formatters and copy/paste.
- **Storage path only:** clean Markdown, but rejected because insertion,
  deletion, and page restructuring invalidate positional paths.
- **Text hash only:** clean and simple, but rejected because edited text loses
  identity and repeated text is ambiguous.
- **Baseline AST in a sidecar:** selected. It keeps the document clean and
  supports strict structural diffing while making ambiguity an explicit
  blocking result.

## Invariants

- Confluence Storage XML `X0` from a complete API v2 snapshot is canonical.
- Human-edited Markdown `Mw` is an editing view and is never overwritten.
- The front matter contains provenance and a sidecar reference only.
- The sidecar is metadata, not a second editable document.
- A source feature has an explicit disposition: preserved, equivalently
  normalized, intentionally removed through a reviewed future mechanism, or
  blocked. There is no unreported `dropped` disposition.
- A mapping confidence score is not sufficient authorization. Mapping uses
  deterministic rules with a unique result or fails closed.
- Candidate Storage `Xc` is not canonical. Re-fetched accepted Storage `X1`
  remains the post-write source of truth.
- Existing version, permission, plan-digest, one-PUT, no-retry, and
  postcondition gates continue to apply.

## Artifact model

The preserving workflow uses these logical artifacts:

| Symbol | Meaning |
| --- | --- |
| `X0` | canonical source Storage XML from the complete snapshot |
| `M0` | Markdown body originally projected from `X0` |
| `A0` | immutable preservation sidecar generated with `M0` |
| `Mw` | human-edited Markdown input |
| `Xc` | candidate Storage reconstructed from `Mw`, `A0`, and `X0` |
| `Mc` | Markdown and preservation projection generated from `Xc` |
| `X1` | accepted Storage re-fetched after a successful update |
| `Ma` | Markdown and preservation projection generated from `X1` |

The editable package remains page-ID based:

```text
pages/<pageId>/
├── page.md
├── page.metadata.json
├── page.attributes.json
└── diagnostics.json
```

`page.md` has only the existing `mikuConfluence` front matter pointer. The
future sidecar revision records the normalized `M0` block model required for
mapping, so an untouched copy of the full Markdown file is not required beside
the working file. The current v4 sidecar renders top-level opaque Storage as a
compact extension and stores its fragment only in the sidecar. Nested
unsupported content retains the existing v1 `confluence-storage` fallback;
that fallback is intentionally outside the 22.2c rescue subset.

`M0` and `Mw` body trees exclude both the front matter and the first H1 document
envelope. The existing title rule remains: after front matter, the first H1 is
plain text equal to the snapshot title and is not mapped as page-body content.
Title updates remain outside the preserving profile.

Because the baseline model contains visible page text, the sidecar has the same
confidentiality as `page.md` and `body.storage.xml`. It is not telemetry, must
not be logged wholesale, and must not be included in diagnostics.

## Markdown cleanliness policy

The default format MUST NOT add a hidden comment or identifier to every
heading, paragraph, list item, or table cell. Such markers would make copied
Markdown noisy and would be easy for formatters to move or delete.

The only Confluence-specific syntax allowed in a compact-extension
`page.md` is:

- the one document-level `mikuConfluence` front matter mapping; and
- a compact visible `confluence-extension` block for a construct that ordinary
  Markdown cannot represent.

For example:

````markdown
```confluence-extension
blockKey: "b-<deterministic digest>"
kind: "structured-macro"
label: "info"
```
````

An extension block is deliberately conspicuous. Its payload is opaque and
read-only in the preserving profile. It contains no raw XML; the exact
sidecar fragment is selected by `blockKey`. Duplicate, missing, changed, or
unknown keys block mapping. Edits inside the extension are not treated as
ordinary Markdown authoring until a separate typed-macro or raw-Storage
authoring contract exists.

The initial extension grammar is intentionally small: the info string is
exactly `confluence-extension`; the body is a generated three-field mapping in
the fixed order `blockKey`, `kind`, `label`; values are double-quoted scalar
strings; no extra field, multiline value, alias, or tag is accepted.
`blockKey` matches `^b-[a-f0-9]{64}$`. `kind` is an allowlisted diagnostic
category, while `label` is a non-authoritative human hint. The sidecar, never
the label, supplies the Storage fragment.

Copying `page.md` without its sidecar remains useful as readable Markdown, and
the extension makes omitted content visible. It is not a preservation-capable
round-trip package. Lossless preparation requires the complete page directory.

Front matter is parsed as data, not with a loose regular expression. The
initial implementation accepts the generated mapping/scalar subset, rejects
duplicate keys, aliases, merge keys, custom tags, and multiple front matter
documents, and requires every member of the reserved `mikuConfluence`
namespace to match its schema. Other top-level namespaces may remain as local
author metadata, but are never converted to Storage or included in a
Confluence request.

## Sidecar revision

The v1 sidecar stored only `storagePath` annotations. Phase 22.2a implemented
the v2 schema with a digest-bound top-level block map. Phase 22.2b-2 advances
the generated sidecar to v3 and adds exact inline-range evidence for the typed
inline subset. Phase 22.2c advances it to v4, adding top-level raw fragments
and compact opaque extension keys; nested block mapping remains a later slice:

```json
{
  "schemaVersion": "miku-confluence.markdown-page-attributes/v4",
  "pageId": "229480",
  "source": {
    "version": 7,
    "storageSha256": "<X0 digest>",
    "markdownBodySha256": "<canonical M0 body digest>",
    "mappingProfile": "miku-confluence.markdown-block-map/v1"
  },
  "blocks": [
    {
      "blockKey": "b-<deterministic digest>",
      "nodeName": "p",
      "storagePath": "$.children[4]",
      "storageSubtreeSha256": "<source subtree digest>",
      "baseline": {
        "kind": "paragraph",
        "normalized": {},
        "normalizedSha256": "<normalized block digest>",
        "parentKey": null,
        "previousKey": "b-...",
        "nextKey": "b-...",
        "occurrence": 1
      },
    }
  ],
  "extensions": [
    {
      "blockKey": "b-<deterministic digest>",
      "kind": "structured-macro",
      "label": "info",
      "storagePath": "$.children[5]",
      "storageFragment": "<ac:structured-macro .../>",
      "storageFragmentSha256": "<digest>"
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
  ]
}
```

Normative requirements for the v4 schema are:

- `blockKey` is generated deterministically from the export, but is not a
  Confluence content ID and is never sent to Confluence. It appears in
  `page.md` only for a compact opaque extension, never on ordinary Markdown
  blocks.
- specifically, `blockKey` is `b-` plus lowercase SHA-256 of the UTF-8 JCS
  serialization of `{"markdownPath": ..., "nodeName": ..., "pageId": ...,
  "storagePath": ..., "storageSubtreeSha256": ...}`. It identifies one block
  only within the digest-bound export lineage; it is not expected to survive an
  independent re-export or page move.
- `baseline.normalized` contains the minimum normalized `M0` subtree needed to
  perform deterministic structural alignment. It may duplicate visible text;
  a digest alone is insufficient to recognize a deliberately edited block.
- source paths and subtree digests prove origin but are not edit-stable
  selectors.
- neighbor and parent keys provide structural context. They are not used alone
  to guess a match.
- v4 raw Storage fragments are included only for generated top-level extension
  blocks. Arbitrary page XML is not promoted to a writable Markdown syntax.
- a v4 fragment is the exact UTF-8 serialization stored in the sidecar by the
  exporter. Its hash is byte-based. It is not claimed to be an original byte
  slice of `X0`; source-to-fragment structural equivalence is rechecked before
  candidate creation.
- the sidecar and every raw fragment are covered by the front matter digest and
  later immutable plan digest.
- v3 inline items have an `itemKey` derived from their `blockKey`, source
  selector, attribute name, source value, and exact source text digest. They
  record a normalized baseline inline path and exact normalized-text range; the
  path or character offsets alone never establish a match.

## Provenance and stale detection

Preparation validates provenance before mapping content, in this order:

1. Parse the front matter and require the exact supported schema version.
2. Resolve the sidecar path relative to `page.md`; reject absolute paths,
   traversal, symbolic links, and paths outside the page directory.
3. Require the exact sidecar byte digest recorded in front matter.
4. Require page ID, space ID where applicable, source version, and `X0` digest
   to agree across front matter, sidecar, page metadata, and snapshot.
5. Recompute the sidecar baseline model and its canonical digest.
6. Parse `Mw` without changing its bytes and then begin block alignment.

Editing the Markdown body does not itself make the sidecar stale. Changing or
removing provenance, using a sidecar from another export, modifying sidecar
metadata, or using a different base snapshot does. A stale sidecar is a
blocking error; there is no `--ignore-stale` shortcut in the initial profile.

## Deterministic block alignment

The mapper aligns the baseline Markdown tree in `A0` with the working Markdown
tree from `Mw`. It processes parent containers before children and preserves
document order within each container.

The result for every source block is exactly one of:

- `unchanged`: kind and normalized subtree are identical;
- `edited`: a unique compatible working block is established by the rules
  below, but its normalized content differs;
- `moved`: an otherwise unique block appears under a different compatible
  parent or order;
- `deleted`: no candidate remains after unique alignment;
- `ambiguous`: two or more candidates satisfy the same strongest rule; or
- `incompatible`: the only positional candidate has a different semantic kind
  or unsupported structure.

Rules are applied from strongest to weakest:

1. If the complete normalized `Mw` body equals the baseline body, map every
   node by its already-proven baseline tree position and finish as `no-op`.
2. Match one unique, schema-valid opaque extension `blockKey`; reject a copied
   duplicate or a key whose kind/label no longer agrees with the sidecar.
3. Match a unique normalized subtree digest in the same compatible parent.
4. Match a unique normalized subtree digest elsewhere when moving that block
   is allowed by the content profile.
5. Match an edited block only when its semantic kind is compatible and its
   already-unique parent plus unique predecessor/successor anchors establish
   one candidate.
6. Match a sole remaining compatible source/working block within an already
   unique small container only when no repeated sibling could produce the same
   result.

Start/end boundary sentinels act as neighbor anchors for the first and last
child. Matching is evaluated over the complete ordered container, not greedily
one node at a time. Repeated nodes are accepted only when there is one unique
order-preserving alignment at the strongest applicable rule. If multiple
complete alignments remain, weaker rules MUST NOT break the tie by line number,
nearest distance, text similarity, or a numeric confidence score. The result
is `ambiguous`. New working blocks remain unannotated and are generated from
the writable Markdown profile.

### Block and inline scopes

Block-level presentation such as paragraph alignment or indentation may be
restored to a uniquely mapped edited block when its resulting Storage element
kind remains compatible.

Inline presentation has a narrower rule. Color, font size, underline, and
other range-scoped information may be restored only when the annotated inline
subtree is unchanged or has a unique exact normalized-text range within a
uniquely mapped block. Text-similarity or offset-only matching is forbidden.
Editing across the range boundary produces `inline-mapping-lost` and blocks
the page rather than extending a style to unintended text.

## Preservation disposition

Candidate preparation creates a machine-readable ledger covering every
preserved source item:

| Disposition | Meaning | Apply eligibility |
| --- | --- | --- |
| `preserved-exact` | source value or fragment appears exactly in `Xc` | eligible |
| `preserved-equivalent` | reviewed canonical spelling has the same defined meaning | eligible |
| `server-managed-pending` | value is retained as evidence but exact reuse is not a supported invariant | blocked until verified for that identifier class |
| `server-normalized` | a verified server rule may replace the value and records old-to-new lineage | eligible only for that verified class |
| `removed-pending-review` | mapped source content was deleted in `Mw` | blocked |
| `mapping-lost` | no unique compatible destination exists | blocked |
| `unsupported` | no reviewed reconstruction rule exists | blocked |

There is intentionally no warning-only `dropped` state. A future explicit
discard workflow may approve individual `blockKey` plus preservation-item
digests. A broad `--allow-loss` flag is outside this design.

## Feature policy

### Presentation attributes

`text-align` and `margin-left` are block-scoped. They may be applied to a
uniquely mapped compatible paragraph, heading, or reviewed table element.
`color`, `background-color`, `font-size`, and `data-font-size` are range- or
element-scoped and require the stricter inline mapping rule.

Values are parsed through an allowlisted typed model. Conflicting declarations,
unknown units, multiple arbitrary style declarations, CSS functions, URLs, or
unreviewed attributes are not copied into candidate Storage.

#### Phase 22.2b implementation boundary

The first candidate-builder slice accepts only `text-align` (`left`, `center`,
`right`, `justify`) and non-negative `margin-left` values in px, limited to
10,000px. It applies them only when the source annotation is directly on a
uniquely mapped top-level `p` or same-level `h1`–`h6` element. The source
Storage element is parsed again; a malformed, duplicate, unreviewed, or
sidecar-inconsistent style declaration blocks preparation. Candidate styles
are emitted in a canonical property order and re-validated after generation.

The profile is selected by an explicit `preservationProfile` input to
`page.prepare-markdown-update`. It creates a distinct
`miku-confluence.markdown-preserving-update-plan/v1` plan with
`applyEligible: false`; the existing apply Workflow rejects that plan. A
visible no-op instead retains `X0` byte-for-byte and needs no reconstruction.
This is local review evidence, not a write capability.

Phase 22.2d adds a test-only adapter apply path, invoked only with an injected
fake API port. It validates the immutable preserving plan and all artifact
digests, then performs pre-read → one fake PUT → post-read. It checks each
`preserved-exact` opaque extension at its final candidate `targetStoragePath`.
The current explicit server-normalization rule is
`xml-serializer-exact/v1`: the parsed-and-serialized top-level fragment must
be unchanged at that position, and its digest must occur exactly as many times
as required. Missing, relocated, duplicated, or changed fragments produce
`PRESERVATION_POSTCONDITION_DIVERGENCE` and an `unresolved` attempt. This path
is neither a runtime export nor a CLI command; the ordinary apply Workflow
continues to reject preserving review plans.

`color`, `background-color`, `font-size`, `data-font-size`, underline, and all
other inline or nested presentation were outside 22.2b-1. Phase 22.2b-2 now
restores `color`, `background-color`, `font-size`, and `data-font-size` only
when an unchanged source range occurs exactly once in a uniquely mapped
compatible `p` or heading. A direct `data-font-size` may be restored to its
unchanged complete element range. Nested elements, repeated ranges, whitespace
normalization, range-boundary edits, unknown values, underline, and all other
inline/nested presentation remain blocked rather than being extended to edited
text.

### Opaque identifiers

`local-id`, `ac:local-id`, `ac:macro-id`, and task UUIDs are preserved as
evidence. They are not semantic Markdown identity and are not used as
`blockKey`. Each identifier class remains `server-managed-pending` until a targeted
create/update/re-read test demonstrates whether Confluence accepts, rewrites,
or discards it. A page requiring unverified identifier reuse is not declared a
lossless writable round trip.

After a rule is verified, a server-rewritten identifier may be
`server-normalized`: the immutable plan retains the source value, the accepted
sidecar records the canonical `X1` value, and the postcondition records their
lineage. This avoids pretending that a Confluence-generated identifier is
stable while also avoiding silent loss of its provenance.

### Tables

A simple table eligible under writable profile v1 can use preserving mode when
its row/column shape is unchanged and every annotated table, row, or cell maps
uniquely. Cell text may change under the ordinary inline rules. Row/column
insertion, deletion, reordering, merged cells, nested blocks, or layout
metadata without a typed rule blocks preservation.

A complex table remains one opaque extension block. If the block payload is
unchanged, its raw Storage fragment can be reinserted exactly. It is not
partially merged with a Markdown pipe table.

### Macros and other opaque nodes

Structured macros, tasks, layouts, unsupported links, and other opaque nodes
become compact visible `confluence-extension` blocks backed by raw fragments in
the sidecar. An unchanged block is
eligible for exact reinsertion only after its parent placement is uniquely
mapped. Any payload edit, split, merge, or ambiguous move blocks preparation.

Support for a specific macro requires a separate typed model. Macro XML is not
interpreted through a generic attribute copier.

## Candidate construction

The preserving prepare profile performs these local-only steps:

1. Validate provenance and construct normalized `M0` and `Mw` trees.
2. Produce the deterministic block map and preservation ledger.
3. Generate ordinary supported Storage from `Mw`.
4. Reapply only allowlisted preservation items whose mappings and typed values
   are eligible.
5. Reinsert unchanged opaque fragments at uniquely mapped extension positions.
6. Parse the complete `Xc`, validate namespaces and the preserving profile,
   and reject undeclared attributes or nodes.
7. Project `Xc` to `Mc` plus a candidate sidecar `Ac`.
8. Compare visible structure `Mw`/`Mc` and preservation ledger `A0`/`Ac`.
9. Write an immutable plan only when both comparisons are eligible.

The plan adds the source sidecar digest, block-map result, preservation ledger,
candidate-sidecar digest, and preservation postcondition expectations to the
existing update-plan artifacts. Phase 22.2b-1 implements the local candidate,
projection, mapping, and ledger portions for its typed block subset. The
current v1 operation behavior does not change implicitly; preserving mode
requires an explicit versioned profile.

### Phase 22.2a inspection workflow

The first implementation exposes a local-only
`page.inspect-markdown-preservation` workflow. It accepts the same complete
snapshot/page/working-Markdown identity inputs, an explicit preservation
profile, and a new output directory. It reads no credentials, performs no
network request, produces no candidate Storage, and cannot be applied.
Like other local read-class workflows, it requires call-level `--allow READ`
but does not load the environment permission maximum.

```json
{
  "snapshotDirectory": "snapshot",
  "pageId": "229480",
  "workingMarkdownPath": "markdown/pages/229480/page.md",
  "preservationProfile": "miku-confluence.markdown-preservation/v1",
  "outputDirectory": "preservation-inspection"
}
```

The output is atomic and deterministic:

```text
preservation-inspection/
├── preservation-inspection.json
└── artifacts/
    ├── block-mapping.json
    ├── preservation-ledger.json
    └── diagnostics.json
```

The manifest binds snapshot `X0`, working Markdown, front matter, and sidecar
digests. The mapping report records each source `blockKey`, source and working
AST paths, mapping state, exact rule used, and preservation-item count; new
working blocks are listed separately. It contains no confidence score or
absolute path. Repeated inputs produce byte-identical artifacts.

This inspection is review evidence only. A later prepare operation recomputes
and digest-binds the mapping rather than trusting an old inspection directory.

### Preserving prepare selection

The intended CLI surface is an additive input to
`page.prepare-markdown-update`, for example:

```json
{
  "snapshotDirectory": "snapshot",
  "pageId": "229480",
  "workingMarkdownPath": "markdown/pages/229480/page.md",
  "preservationProfile": "miku-confluence.markdown-preservation/v1",
  "outputDirectory": "prepared-update"
}
```

The sidecar path and digest come only from the working document front matter;
a second command-line path is not accepted because two independent sidecar
selectors could disagree. An absent `preservationProfile` keeps the existing
strict v1 behavior. Presence of front matter alone never opts a write into the
new profile. The explicit input is implemented, but its distinct preserving
plan is review-only and is deliberately rejected by the current apply command.

Sidecar v1 remains valid read-only export evidence but lacks the baseline model
required for safe alignment. The inspection workflow reports it as an
unsupported preservation-input version and asks for a fresh export; it never
upgrades a sidecar in place.

## No-op and deletion behavior

When `Mw` is structurally equal to `M0`, the result is still `no-op` and makes
zero requests. It does not rewrite the page merely to normalize or test
attributes.

Deletion of a block carrying preservation data is not automatically interpreted
as permission to lose that data. Initial preserving mode records
`removed-pending-review` and blocks. An explicit item-scoped deletion approval
may be designed later, using the plan digest and exact `blockKey`/item digests.

## Apply and postcondition extension

The guarded apply sequence remains precondition GET, at most one PUT, and
postcondition GET. In addition to the existing version, base Storage, and
visible Markdown checks, preserving mode compares accepted `X1` against a
digest-bound preservation expectation:

- required presentation values must be present with exact or defined
  equivalent normalized meaning;
- unchanged opaque fragments must remain structurally equivalent under an
  explicitly defined server normalization rule;
- server-managed identifiers are reported separately; a verified class may be
  `server-normalized` only when source-to-accepted lineage is recorded, and an
  unverified class remains blocking; and
- missing, relocated, duplicated, or changed required items make the attempt
  `unresolved`, never successful with a warning.

The fake-port slice writes `remote-before.storage.xml`, raw
`accepted.storage.xml`, and `preservation-postcondition.json`; it does not
generate `Ma` or an accepted sidecar. Those artifacts remain required before a
future public preserving apply capability, and must never overwrite `Mw` or
`A0`.

### Phase 22.2e live characterization evidence

On 2026-08-04, the operator-designated scratch page `786445` on the configured
tenant was used for one tightly scoped API v2 update. The version-2 Storage
body retained its existing test paragraphs and added one `info` structured
macro with a UUID-form `ac:macro-id`. A root-only re-read at version 3 returned
Storage byte-identical to the reviewed candidate. The macro and the supplied
identifier were unchanged. A local v4 Markdown export then recorded the macro
as a `confluence-extension` and the identifier as an `ac:macro-id` annotation;
an unchanged preserving prepare was a no-op.

This is characterization evidence for that macro class on that tenant only.
It does not make opaque identifiers generally writable, does not relax
`PRESERVATION_IDENTIFIER_UNVERIFIED`, and does not expose a live preserving
apply route. Other identifier classes and server normalizations need their own
separately approved scratch-page probes.

On the same date, a separately approved top-level table probe supplied one
`ac:local-id` on the same scratch page. The version-3 to version-4 independent
re-read was byte-identical to the reviewed candidate, including the table,
identifier, position, and multiplicity. After removing a literal separator
mistakenly introduced by the temporary probe runner, the version-6 root-only
export recorded the table as a `confluence-extension` and `ac:local-id`
annotation, and a preservation-profile prepare completed as a diagnostics-free
`no-op`. This remains tenant- and table-class-specific characterization
evidence; it does not enable a public preserving apply route or a general
opaque-identifier write allowlist.

Also on 2026-08-05, a separately approved top-level task-list probe added one
container with two tasks to the same scratch page. The version-6 to version-7
independent re-read preserved the candidate byte-identically: the container ID,
each task ID/UUID pair, task order, completion states, top-level location, and
multiplicity all matched. This is evidence for this tenant and task-list class
only. It does not allow a public preserving apply route, a general opaque-ID
write allowlist, or a serializer-normalization allowlist.

## Diagnostic classes

The implementation will reserve stable diagnostics for at least:

- `PRESERVATION_SIDECAR_MISSING`
- `PRESERVATION_SIDECAR_DIGEST_MISMATCH`
- `PRESERVATION_BASE_MISMATCH`
- `PRESERVATION_BLOCK_MAPPING_AMBIGUOUS`
- `PRESERVATION_BLOCK_KIND_INCOMPATIBLE`
- `PRESERVATION_INLINE_MAPPING_LOST`
- `PRESERVATION_EXTENSION_CHANGED`
- `PRESERVATION_ATTRIBUTE_UNSUPPORTED`
- `PRESERVATION_REMOVAL_REQUIRES_REVIEW`
- `PRESERVATION_POSTCONDITION_DIVERGENCE`

Every diagnostic identifies a local `blockKey` and attribute class where one
exists. It must not include a credential, complete response body, or absolute
local path.

## Implementation slices

Implementation follows separately reviewable slices:

1. **22.2a — sidecar v2 and local mapping (implemented):** export baseline
   block records, validate provenance/staleness, align top-level `M0`/`Mw`
   blocks, and emit `page.inspect-markdown-preservation` mapping and ledger
   artifacts. No candidate Storage or write behavior changes.
2. **22.2b-1 — typed block presentation (implemented):** explicit preserving
   prepare mode rechecks source styles and reconstructs direct top-level
   `text-align`/`margin-left` into local candidate, projection, mapping, and
   ledger artifacts. It is review-only and cannot be applied.
3. **22.2b-2 — exact inline presentation (implemented):** v3 sidecars add
   inline-range baseline evidence; a review-only candidate restores typed
   `color`, `background-color`, `font-size`, and `data-font-size` only for
   exact eligible ranges. Range-boundary edits fail closed.
4. **22.2c — opaque extension preservation (implemented):** v4 sidecars hold
   top-level macro/table/storage fragments; generated compact extension blocks
   select them by `blockKey`. Candidate preparation requires exact grammar,
   payload, source-fragment, and placement matches before reinsertion.
5. **22.2d — fake-transport apply (implemented):** an adapter-internal,
   test-only port validates preserving-plan artifacts, performs one fake PUT,
   and re-reads the page. `xml-serializer-exact/v1` verifies opaque fragments'
   location and multiplicity; divergence is unresolved. No live write path is
   added.
6. **22.2e — targeted live characterization (partially implemented):** after
   separate human authorization, one `info` macro with UUID-form
   `ac:macro-id` was probed on the designated scratch page and re-read
   byte-identically. Other opaque identifier and normalization classes remain
   separately approved probes; no class becomes writable from this evidence
   alone.
7. **22.2e-2a — table probe contract (implemented, local-only):** a pure
   `table-ac-local-id` candidate builder and accepted-Storage classifier now
   fixes the first additional probe class. It accepts one append-only table
   fragment with a non-empty `ac:local-id`, records its candidate path and
   digest, and classifies byte-identical preservation, identifier regeneration,
   identifier removal, relocation/duplication, or unresolved normalization.
   No normalization comparator is allowlisted, this module is not exported by
   the runtime or CLI, and it performs no Confluence request. A later live
   probe still requires a separately authorized scratch page and one PUT.
8. **22.2e-2b — live table characterization (completed):** the separately
   approved table probe on scratch page `786445` was accepted byte-identically
   at version 4. The final root-only export at version 6 re-captured the table
   extension and identifier annotation, and a preserving no-op prepare
   succeeded. It is evidence for this table class on this tenant only.
9. **22.2e-2c — task-list probe contract (implemented, local-only):** a pure
   append-only task-list candidate builder and accepted-Storage classifier now
   retains the container ID, task ID/UUID pairs, order, and completion state as
   separate comparison inputs. It classifies changed IDs, missing IDs, moved or
   duplicated task identities, and unallowlisted state/content differences.
   It performs no Confluence request; a future live probe still requires a
   separately approved scratch page, exact fragment, and one PUT.
10. **22.2e-2d — live task-list characterization (completed):** the separately
    approved task-list probe on scratch page `786445` was accepted
    byte-identically at version 7. The evidence is limited to this tenant and
    task-list class; it adds no public live apply route or general identifier /
    normalization allowance.

## Required fixtures and acceptance cases

The sanitized page `229480` fixture remains the conformance base. Tests must
cover at least:

1. unchanged Markdown produces a zero-request no-op and retains all sidecar
   information;
2. editing an ordinary unstyled paragraph does not affect preservation records
   elsewhere;
3. editing text in a uniquely mapped aligned paragraph retains its block-level
   alignment;
4. editing across a colored or font-sized inline range blocks rather than
   spreading or dropping the style;
5. insertion and unique movement of ordinary blocks remain deterministic;
6. repeated sibling content that admits two mappings is ambiguous and blocks;
7. an unchanged macro or complex table sidecar fragment is byte-preserved
   locally while `page.md` contains only its compact extension reference;
8. changing an opaque extension payload blocks;
9. row/column shape changes in an annotated table block;
10. sidecar substitution, digest change, front matter removal, base-version
    drift, and Storage-digest drift all block before candidate generation;
11. fake accepted Storage missing a required attribute produces unresolved
    postcondition divergence; and
12. a fake re-read that changes, relocates, or duplicates an opaque extension
    produces `PRESERVATION_POSTCONDITION_DIVERGENCE`; and
13. no fixture or normal test contacts a Confluence site.

## Non-goals

- perfectly mapping arbitrary document rewrites without inline identity
- hiding unsupported content or loss diagnostics to make Markdown look cleaner
- generic editable raw XML in Markdown
- automatic conflict resolution, retry, rollback, move, or deletion
- attachment upload or Page/attachment reference remapping
- treating Confluence-generated identifiers as stable without evidence
- enabling existing-page synchronization merely because local mapping succeeds
